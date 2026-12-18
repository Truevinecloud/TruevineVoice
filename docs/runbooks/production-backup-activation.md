# W1-10 production backup activation

**In Progress.** Approve the reviewed deployment SHA, private R2 bucket and
location/endpoint, signer host, recovery host, custody, alert routing and
PostgreSQL access before running the commands. An existing bucket may be used
only after its private-access, location/endpoint and lock configuration are
read back and recorded. A separate legal or owner residency decision is
required only if one is applicable; recovered Section 31 does not require EU
jurisdiction. This procedure is separate from application CI/CD. Use the
approved release artifact wherever `SOURCE` appears.

The plan-first host automation, role installation, pinned SSH client and
capacity checks are documented in
[independent backup-host provisioning](backup-host-provisioning.md). It does
not replace the approval gates below and does not provision cloud resources.

## Production installation

Preflight the Ubuntu package sources. Require PostgreSQL 18 clients from the
already configured trusted PostgreSQL repository and AWS CLI v2 with
`put-object --if-none-match` support. Obtain the approved, signature-verified AWS
CLI v2 distribution if the Ubuntu package does not provide that capability.
`node` is the pinned runtime shipped through the established deployment setup.

```bash
sudo apt-get update
sudo apt-get install --no-install-recommends age postgresql-client-18 openssh-client util-linux
command -v aws
aws --version
aws s3api put-object --generate-cli-skeleton input | grep -F '"IfNoneMatch"'
/usr/lib/postgresql/18/bin/pg_dump --version
```

If the AWS CLI capability check fails, install the approved CLI v2 release
with the verified AWS signing keyring staged by the operator. Select the
architecture and approved exact CLI version before downloading.

```bash
sudo apt-get install --no-install-recommends ca-certificates curl unzip gpgv
case "$(uname -m)" in
  x86_64) cli_arch=x86_64 ;;
  aarch64) cli_arch=aarch64 ;;
  *) exit 1 ;;
esac
cli_version='<approved-exact-aws-cli-version>'
aws_keyring='<absolute-path-to-verified-aws-cli-signing-keyring>'
cli_stage=$(mktemp -d)
cli_archive="https://awscli.amazonaws.com/awscli-exe-linux-${cli_arch}-${cli_version}.zip"
curl --fail --silent --show-error "$cli_archive" -o "$cli_stage/aws.zip"
curl --fail --silent --show-error "$cli_archive.sig" -o "$cli_stage/aws.zip.sig"
gpgv --keyring "$aws_keyring" "$cli_stage/aws.zip.sig" "$cli_stage/aws.zip" || exit 1
unzip -q "$cli_stage/aws.zip" -d "$cli_stage"
sudo "$cli_stage/aws/install" --bin-dir /usr/local/bin --install-dir /usr/local/aws-cli
```

Verify the CLI capability again before installing the backup service. Use the
package manager or the AWS CLI installer's approved update procedure if a
different version already exists.

```bash
getent passwd truevine-backup >/dev/null ||
  sudo useradd --system --user-group --no-create-home --home-dir /nonexistent \
    --shell /usr/sbin/nologin truevine-backup
sudo install -d -o root -g truevine-backup -m 0750 /etc/truevine/backup-capture
sudo install -d -o truevine-backup -g truevine-backup -m 0700 /var/lib/truevine-backup

SHA='<approved-deployed-sha>'
SOURCE="/var/www/TruevineVoice/releases/$SHA"
DEST="/opt/truevine-backup/releases/$SHA"
TRUSTED_CHECKSUMS='<absolute-path-to-approved-sha256-manifest>'
test -d "$SOURCE/infrastructure/backup"
sudo install -d -o root -g root -m 0755 "$DEST/infrastructure/backup/lib"
units=(truevine-backup.service truevine-backup.timer
       truevine-backup-freshness.service truevine-backup-freshness.timer)
for name in backup.sh monitor-backup.sh request-r2-upload.sh lib/common.sh "${units[@]}"; do
  sudo install -o root -g root -m 0644 \
    "$SOURCE/infrastructure/backup/$name" "$DEST/infrastructure/backup/$name"
done
( cd "$DEST" && sudo sha256sum --strict --check "$TRUSTED_CHECKSUMS" ) || exit 1
sudo ln -s "$DEST" /opt/truevine-backup/current.pending
sudo mv -Tf /opt/truevine-backup/current.pending /opt/truevine-backup/current
for name in "${units[@]}"; do
  sudo install -o root -g root -m 0644 "$DEST/infrastructure/backup/$name" "/etc/systemd/system/$name"
done
```

The reviewed release also contains non-secret activation helpers:

```bash
# Generate this on an independently verified checkout before copying it to
# the VPS. The output contains checksums only.
"$SOURCE/infrastructure/backup/generate-install-manifest.sh" \
  "$SOURCE" "$TRUSTED_CHECKSUMS"

# For a newly approved bucket, apply the complete policy from the
# administrative storage host only. Do not run this until the bucket and
# jurisdiction have been approved.
LOCK_RULES="$SOURCE/infrastructure/backup/r2-lock-rules.json"
wrangler r2 bucket lock set "$BUCKET" --file "$LOCK_RULES"
wrangler r2 bucket lock list "$BUCKET"
```

For an existing bucket, list and record the current rules before any change.
Do not use `lock set`/`locks replace` to make it match the repository policy
until the storage owner has explicitly approved removal or shortening of every
omitted rule. Cloudflare gives the longest retention rule precedence when rules
overlap; preserving an existing indefinite rule is safer than silently
weakening it. An additive `prod/config/` rule may be applied only as a separate
owner-approved configuration change, followed by a readback.

Generate the checksum manifest for these eight paths on an independent trusted
checkout of the reviewed SHA. Include paths relative to the release root and
provision the manifest into a root-owned directory on the VPS. Use the same
verification procedure to roll back the backup tooling
independently of an application rollback. Keep the previous installation
available and perform backup-tool changes outside an active job.

Install the environment from the template using `sudo install -o root -g root
-m 0600 "$SOURCE/infrastructure/backup/backup.env.example" /etc/truevine/backup.env`
and `sudoedit /etc/truevine/backup.env`. Set the exact private bucket and
jurisdiction endpoint. Keep the template’s database, role and prefix names in
sync with the approved host inventory and signer configuration.

Install reviewed, secret-free `deployment.json` and `host-recovery.json` in
`/etc/truevine/backup-capture` as root:truevine-backup, mode `0640`. Start from
the host’s deployment configuration. Review the copy before placing it in the
capture directory. In `host-recovery.json`, record PostgreSQL cluster name and
version, approved schema and migration owners, needed extensions, PostgreSQL
and Redis configuration file paths and required nonsecret settings, PM2 process
names and start procedure, deployed release SHA and runtime version, and the
location of protected recovery instructions. Refresh these documents when
host recovery settings change. Exclude live env files, raw service dumps,
credential material and any client identifiers.

## PostgreSQL access

Have the PostgreSQL administrator confirm schema, object owners, role
inheritance, RLS and extension requirements. Apply the following for the
confirmed database, schema and migration owner. Replace the
`actual_migration_owner` value with the real role before execution.

```bash
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d truevine_voice \
  -v migration_owner='<actual_migration_owner>' <<'SQL'
CREATE ROLE truevine_backup LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE truevine_voice TO truevine_backup;
GRANT USAGE ON SCHEMA public TO truevine_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO truevine_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO truevine_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_owner" IN SCHEMA public GRANT SELECT ON TABLES TO truevine_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_owner" IN SCHEMA public GRANT SELECT ON SEQUENCES TO truevine_backup;
SQL
```

The proposed local authentication is peer mapping on the native Unix socket.
Locate the files with `sudo -u postgres psql -XAtc 'SHOW hba_file'` and the
equivalent `SHOW ident_file`. The approved DBA change places these rules
before broad matches in `pg_hba.conf`; put the mapping in `pg_ident.conf`.

```text
local truevine_voice truevine_backup peer map=truevine_backup
local all truevine_backup reject
host all truevine_backup 0.0.0.0/0 reject
host all truevine_backup ::/0 reject
```

```text
truevine_backup truevine-backup truevine_backup
```

After the DBA validates the configuration with `pg_hba_file_rules` and
`pg_ident_file_mappings`, reload under the approved change using
`sudo -u postgres psql -XAtc 'SELECT pg_reload_conf()'`. Confirm via
`sudo -u truevine-backup /usr/lib/postgresql/18/bin/psql -XAtw -h /var/run/postgresql
-U truevine_backup -d truevine_voice -c 'SHOW server_version_num'`. Record
`180007` for PostgreSQL 18.7. Confirm the role cannot modify app tables or
access other application databases. Resolve missing read access with explicit
grants or reviewed policy. An incomplete dump is a failed backup.

After the role and authentication mapping are approved, run the release
preflight as the backup OS account. It performs no grants, reloads, writes or
application queries:

```bash
sudo -u truevine-backup \
  env BACKUP_PG_BIN_DIR=/usr/lib/postgresql/18/bin \
      BACKUP_PG_HOST=/var/run/postgresql \
      BACKUP_PG_PORT=5432 \
      BACKUP_PG_DB=truevine_voice \
      BACKUP_PG_ROLE=truevine_backup \
  bash /opt/truevine-backup/current/infrastructure/backup/postgres-preflight.sh
```

Expected output is one sanitized `PASS` line with
`server_version_num=180007` and `read_only_tables=0`.

## R2 and key custody

### Signer-host readiness gate

Do not create the Cloudflare token until all of these are recorded:

1. The signer is an independently administered Linux host, not production or
   the recovery host, with a pinned SSH host key and a dedicated
   `truevine-backup-signer` account.
2. The bucket's exact standard endpoint and automatic/default placement are
   approved. The confirmed endpoint is
   `https://12c61e809c4756b387f2639f0e84fbcf.r2.cloudflarestorage.com`.
   `WEUR` does not select the `.eu` endpoint, and recovered Section 31 does
   not require that jurisdiction.
3. The bucket lock readback shows both `prod/postgres/` and `prod/config/`
   enabled with `maxAgeSeconds: 172800`.

The current repository evidence does not yet confirm all three gates. The
credential incident gate in
[`w1-10-r2-credential-incident.md`](../w1-10-r2-credential-incident.md) must
also be closed before creating a replacement token. The following commands
prepare the signer without creating a token or contacting R2. Run them only on
the approved signer host:

```bash
set -eu
test "$(uname -s)" = Linux
getent passwd truevine-backup-signer >/dev/null || \
  sudo useradd --system --user-group --no-create-home --home-dir /nonexistent \
    --shell /bin/sh truevine-backup-signer
command -v /usr/bin/node >/dev/null
/usr/bin/node --version
sudo install -d -o root -g root -m 0755 /opt/truevine-backup
sudo install -d -o root -g truevine-backup-signer -m 0750 /etc/truevine
```

The signer account uses `/bin/sh` because OpenSSH invokes the user's shell for
an authorized-key forced command. The account has no unrestricted key: its only
root-owned authorized key uses `restrict`, a pinned source and the exact Node
mint command below. Use `/usr/sbin/nologin` for the recovery service account,
which never accepts SSH.

Install the reviewed signer script from the approved release checkout. The
script must be root-owned and not writable by the signer account:

```bash
SOURCE='<absolute-path-to-approved-release-checkout>'
sudo install -o root -g root -m 0644 \
  "$SOURCE/infrastructure/backup/mint-r2-upload.mjs" \
  /opt/truevine-backup/mint-r2-upload.mjs
sudo sha256sum /opt/truevine-backup/mint-r2-upload.mjs
sudo stat -c '%U:%G %a %n' \
  /opt/truevine-backup/mint-r2-upload.mjs /etc/truevine
```

Create the exact protected configuration path, then enter values through the
approved secure editor or password-manager mechanism. Do not use a shell
heredoc, command-line assignment, environment variable, terminal paste
recording or chat message for the secret values:

```bash
sudo install -o truevine-backup-signer -g truevine-backup-signer -m 0600 \
  /dev/null /etc/truevine/r2-signer.json
sudo -u truevine-backup-signer -H \
  env HISTFILE=/dev/null VISUAL=/usr/bin/vi EDITOR=/usr/bin/vi \
  /usr/bin/vi -n -u NONE -i NONE /etc/truevine/r2-signer.json
sudo chown truevine-backup-signer:truevine-backup-signer /etc/truevine/r2-signer.json
sudo chmod 0600 /etc/truevine/r2-signer.json
```

The file contains exactly these fields. The confirmed bucket uses automatic
placement and the standard endpoint below. Use a `.eu` endpoint only if a
separate future bucket with an actual EU jurisdictional restriction is
approved:

```json
{
  "accountId": "12c61e809c4756b387f2639f0e84fbcf",
  "accessKeyId": "<dedicated-r2-parent-read-write-access-key-id>",
  "secretAccessKey": "<dedicated-r2-parent-read-write-secret>",
  "bucket": "truevinevoice-prod-backups",
  "endpoint": "https://12c61e809c4756b387f2639f0e84fbcf.r2.cloudflarestorage.com",
  "keyPrefix": "prod/postgres",
  "configPrefix": "prod/config"
}
```

The file must be owned by `truevine-backup-signer`, mode `0600`, and must
never be copied to production, recovery, GitHub, logs or shell history.

After resource approval, use either a newly created dedicated private R2
bucket or an already provisioned bucket whose private access and
location/endpoint have been independently verified. There must be no public
endpoint or public access. Use the approved standard endpoint and region
`auto`.

For a new bucket, apply two-day bucket locks (`172800` seconds) to
`prod/postgres/` and `prod/config/` using the separately administered storage
configuration identity on the admin host. Save the policy and apply it with
`wrangler r2 bucket lock set "$BUCKET" --file "$LOCK_RULES"` using the approved
Wrangler installation, then read it back with
`wrangler r2 bucket lock list "$BUCKET"`.

For an existing bucket, do not replace or remove an existing lock as part of
this procedure. Record the current rules and obtain an explicit storage-policy
decision if they differ from the reviewed policy. A separate additive
`prod/config/` rule can be considered, but it does not change the disposition
of an existing indefinite `prod/postgres/` rule until readback verifies the
approved replacement. See the recorded
[R2 bucket evidence](../w1-10-r2-bucket-evidence-2026-12-17.md).

```json
{
  "rules": [
    {"id":"postgres-upload-window","enabled":true,"prefix":"prod/postgres/","condition":{"type":"Age","maxAgeSeconds":172800}},
    {"id":"config-upload-window","enabled":true,"prefix":"prod/config/","condition":{"type":"Age","maxAgeSeconds":172800}}
  ]
}
```

Leave lifecycle expiration of both completed-object prefixes disabled. Retain
the provider default abandoned multipart cleanup. Review lock status and
verify lock behavior in an approved disposable prefix before acceptance.

### Credential incident gate

The earlier R2 token and S3 credentials exposed in a screenshot are
compromised. Do not create or install a replacement until revocation is
confirmed through the approved Cloudflare administration path. Record only a
sanitized revocation reference and timestamp. Never reuse or reproduce the
exposed values. Do not place any R2 credential in GitHub Actions; the parent
token belongs only in the protected signer file.

Use these independent credentials after that gate is closed:

- Signer host only. Keep the R2 parent Object Read & Write token in a dedicated
  account’s mode-`0600` JSON file, scoped by Cloudflare to the single
  `truevinevoice-prod-backups` bucket. Configure `accountId`, `accessKeyId`,
  `secretAccessKey`, the exact approved `bucket` and `endpoint`, and the exact
  `prod/postgres` and `prod/config` prefixes. The non-secret contract is
  recorded in
  [`r2-signer-policy.json`](../../infrastructure/backup/r2-signer-policy.json).
  Install the reviewed `mint-r2-upload.mjs` on the signer. In its dedicated
  account’s authorized keys, configure the production backup SSH public key
  with `restrict,command="/usr/bin/node /opt/truevine-backup/mint-r2-upload.mjs /etc/truevine/r2-signer.json"`.
  The parent token stays off production. The signer must accept only the
  approved source and pinned SSH host and user key pair.
- Production. Install a dedicated SSH private key mode `0600` owned by
  `truevine-backup`. In the root-maintained
  `/etc/truevine/backup-signer-ssh.conf` set the
  `truevine-backup-signer` host alias, explicit host and user, absolute
  `IdentityFile` and pinned `UserKnownHostsFile`, `BatchMode yes`,
  `IdentitiesOnly yes` and `StrictHostKeyChecking yes`. Put the following
  in root:truevine-backup mode-`0640` `/etc/truevine/backup-aws.conf`.
- Recovery host only. Install a dedicated bucket-scoped Object Read only
  credential. It permits GetObject, HeadObject and ListObjectsV2. Store the
  credentials in a mode-`0600` AWS credential file owned by `truevine-recovery`.
- Retention operator only. Keep the separately provisioned bucket-scoped
  deletion credential off production and off the verification service. Run
  `bash infrastructure/backup/plan-retention.sh` to review complete inventory.
  On approval, serialize retention runs on the operator host and run
  `AWS_PROFILE=truevine-retention bash infrastructure/backup/plan-retention.sh --apply`.
  This recalculates the keep set and removes only complete points outside it
  after the three-day guard. Investigate incomplete or partly deleted sets
  using the run report and manifest-last rules before cleaning up exact keys.
  Reconcile retention periodically from the plan and preserve the audit log.

```ini
[profile truevine-upload]
region = auto
credential_process = /usr/bin/bash /opt/truevine-backup/current/infrastructure/backup/request-r2-upload.sh
```

The signer scopes `PutObject` and `GetObject` to three exact keys for one run.
It must not mint a list, delete, bucket-administration or catalog permission.
Conditional PUT prevents ordinary overwrite and the bucket lock enforces
write protection even if the client omits that condition. Single PUT is
bounded by R2's single-upload limit. A backup above that limit fails and
requires a separately reviewed multipart implementation before activation.
Test permitted upload/readback, denied deletion, denied list and denied
cross-key access with scoped credentials on an approved test point. Test
read/list and denied mutation for the recovery credential separately.

On the owner-approved offline key generation system only, use `umask 077`,
`age-keygen -o recovery.agekey` and `age-keygen -y recovery.agekey > recipient.txt`.
Verify the public recipient through a separate custody channel. Install
`recipient.txt` on production as
`/etc/truevine/backup-recipient.txt`, root:truevine-backup mode `0640`.
Keep two protected offline identity copies under independent custody and
prove a copy with verify-only. Rotate recipients with custody approval and
retain old identities until all their points expire. Install the automation's
recovery identity only on the approved recovery host. See the
[native recovery runbook](postgres-redis-recovery.md) for application secrets.

## Manual backup, monitoring and isolated recovery

```bash
sudo systemd-analyze verify /etc/systemd/system/truevine-backup{,-freshness}.{service,timer}
sudo systemctl daemon-reload
sudo systemctl start truevine-backup.service
sudo systemctl start truevine-backup-freshness.service
sudo systemctl show truevine-backup.service -p Result -p ExecMainStatus
sudo systemctl show truevine-backup-freshness.service -p Result -p ExecMainStatus
```

Configure an external monitor for failed services and missed daily/weekly
success observations, including an unreachable host. Verify the alert delivery
path before enabling scheduling. The default local freshness threshold is 30h,
the daily check runs at 06:00 UTC, and nightly backup is scheduled for 02:00 UTC.

On the approved recovery host install the pinned Node runtime, age, AWS CLI,
PostgreSQL 18 client, and the reviewed backup and integrity scripts into the
same root-owned release layout. The recovery account needs only a private
mode-`0600` identity, read-only credential and writable private temporary
staging. Install `truevine-backup-verify.{service,timer}` there. Use a private
`/etc/truevine/recovery.env` with `BACKUP_STORE=s3`, bucket, endpoint, prefixes,
`BACKUP_PG_DB=truevine_voice`, `BACKUP_PG_BIN_DIR=/usr/lib/postgresql/18/bin`,
`BACKUP_KEYFILE` and `AWS_SHARED_CREDENTIALS_FILE` pointing to the two private
recovery-account files, and `AWS_REGION=auto`. Use the read-only profile.

Use the commands in [the W6-03 drill](../w6-03-restore-drill.md) for a named
verify-only run and for the separately approved actual restore. Weekly
automation only verifies archive integrity and readability. Confirm manual
verification from the recovery host using
`sudo systemctl start truevine-backup-verify.service` before scheduling.

After approval and success of the first manual backup and recovery verification:

```bash
# Production
sudo systemctl enable --now truevine-backup.timer truevine-backup-freshness.timer
systemctl list-timers truevine-backup.timer truevine-backup-freshness.timer
# Recovery host
sudo systemctl enable --now truevine-backup-verify.timer
systemctl list-timers truevine-backup-verify.timer
```

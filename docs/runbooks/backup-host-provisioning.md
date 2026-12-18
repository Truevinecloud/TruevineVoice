# Independent backup-host provisioning

**Status:** Prepared only. No host, account, credential, key or timer has been
provisioned by this repository work.

This runbook prepares two independent Linux roles:

- **signer:** holds only the bucket-scoped R2 parent credential and accepts one
  forced SSH command from production;
- **recovery:** holds only the age recovery identity and bucket-scoped read
  credential, verifies recovery points and is used for separately approved
  isolated restores.

The roles must be on separate hosts, separate from the production VPS, with
different owner custody, SSH keys and host fingerprints. OCI provisioning and
account authentication remain owner actions. Do not use these scripts to create
cloud resources.

## Preconditions

The owner must privately record:

1. the selected signer and recovery host aliases, OS versions and host-key
   fingerprints;
2. the separate operator SSH source CIDRs and the production source CIDR for
   the signer;
3. the approved release SHA and checksum manifests generated from an independent
   clean checkout;
4. independent host and key custody approval; and
5. closure of the exposed R2 credential revocation gate before entering a new
   signer credential.

The approval JSON files are private, non-secret records. Each must contain only
the action, role/host, release SHA where applicable, an owner reference and a
short future `expiresAt`; role installation additionally requires explicit
`separateFromOtherBackupRole` and `credentialIncidentClosed` assertions. The
scripts reject missing independence assertions or expired approvals. Never put
a token, password, private key, age identity or database URL in an approval
file.

## 1. Prepare each host

Run the following in **plan mode first** from the reviewed checkout. The plan
does not install packages or modify the host:

```bash
bash infrastructure/backup/provision-host.sh \
  --role signer \
  --ssh-allow-from '<production-source-cidr>' \
  --ssh-allow-from '<operator-source-cidr>'

bash infrastructure/backup/provision-host.sh \
  --role recovery \
  --ssh-allow-from '<operator-source-cidr>'
```

After the owner has approved the plan and the host identity is confirmed, run
the same command with the matching private approval file and `--apply` on its
target host. The script:

- accepts only AMD64 or ARM64;
- creates distinct locked service accounts;
- disables root/password SSH and forwarding;
- uses UFW default-deny inbound rules with only the supplied SSH CIDRs;
- applies conservative kernel/network settings and unattended security-update
  timers; and
- installs recovery packages only on the recovery host.

The signer account uses `/bin/sh` intentionally: OpenSSH must invoke a shell
for a forced command. It has no usable interactive key; the only authorized
key is root-owned and uses `restrict`, an exact source CIDR and the exact
`mint-r2-upload.mjs` command. The recovery account uses `nologin` and is
explicitly denied SSH access.

## 2. Install reviewed role artifacts

On an independent trusted checkout at the approved SHA, generate manifests:

```bash
bash infrastructure/backup/generate-host-manifest.sh \
  --role signer /path/to/clean/checkout /path/to/private/signer.sha256

bash infrastructure/backup/generate-host-manifest.sh \
  --role recovery /path/to/clean/checkout /path/to/private/recovery.sha256
```

The signer installation reads the new parent R2 configuration from a protected
file path. It validates the exact approved bucket, standard endpoint and
prefixes, and copies it to mode `0600`; the value is never an argument or
output. Run it only after the incident gate, bucket-lock readback and signer
independence gates are closed:

```bash
bash infrastructure/backup/install-backup-role.sh \
  --role signer \
  --source /path/to/clean/checkout \
  --release-sha '<approved-40-character-sha>' \
  --checksums /path/to/private/signer.sha256 \
  --approval-file /path/to/private/signer-install-approval.json \
  --signer-config /path/to/private/r2-signer.json \
  --production-public-key /path/to/private/production-backup.pub \
  --source-cidr '<production-source-cidr>' \
  --apply
```

The production public key is not a secret. Keep the matching private key only
on production. The signer script does not test connectivity or mint temporary
credentials.

On the recovery host, enter the age identity and read-only AWS credential file
through the approved custody mechanism, then install them by path:

```bash
bash infrastructure/backup/install-backup-role.sh \
  --role recovery \
  --source /path/to/clean/checkout \
  --release-sha '<approved-40-character-sha>' \
  --checksums /path/to/private/recovery.sha256 \
  --approval-file /path/to/private/recovery-install-approval.json \
  --age-key /path/to/private/recovery.agekey \
  --aws-credentials /path/to/private/recovery-aws.credentials \
  --apply
```

The recovery installer installs the verify-only service and timer but does not
enable or start them. It installs no application, worker, provider or
production database credentials.

## 3. Install production's pinned signer client

Only after the signer host fingerprint and production key custody are approved,
run this on production. It makes no network connection:

```bash
bash infrastructure/backup/install-signer-ssh-client.sh \
  --signer-host '<approved-signer-host>' \
  --private-key /path/to/private/production-backup.key \
  --known-hosts /path/to/private/signer.known_hosts \
  --approval-file /path/to/private/production-signer-client-approval.json \
  --apply
```

The resulting SSH and AWS configuration uses `BatchMode`, `IdentitiesOnly`,
strict pinned host keys and the existing `request-r2-upload.sh` credential
process. The parent R2 credential is not installed on production.

## 4. Acceptance and activation boundary

Run the read-only local checks on each host:

```bash
bash infrastructure/backup/accept-backup-host.sh --role signer
bash infrastructure/backup/accept-backup-host.sh --role recovery
```

They do not contact R2, PostgreSQL, the signer or a provider, and they do not
start backup, restore, timer or container work. Connectivity and the first
encrypted backup remain separate owner-approved acceptance steps in the
[production activation runbook](production-backup-activation.md).

For recovery capacity, first obtain sanitized dump, ciphertext, configuration
archive and database sizes from the selected recovery point/evidence. Then run:

```bash
bash infrastructure/backup/measure-host-capacity.sh \
  --path /var/lib/truevine-backup \
  --database-bytes '<sanitized-db-bytes>' \
  --dump-bytes '<manifest-dump-bytes>' \
  --cipher-bytes '<manifest-cipher-bytes>' \
  --config-bytes '<manifest-config-cipher-bytes>'
```

The capacity check is a floor and safety gate, not an RTO/RPO claim. Record its
sanitized output with the host fingerprint and selected backup timestamp.

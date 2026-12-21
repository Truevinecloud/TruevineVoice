# W1-10 backup preparation

Status: **preparation only; W1-10 remains In Progress**.

The repository already contains the non-secret signer/recovery role manifests,
checksum generators, two-day R2 lock policy, read-only PostgreSQL preflight and
host acceptance scripts. This change fixes the option-pattern parser error in
`install-backup-role.sh` so the prepared installer can actually parse its
documented options.

No credential, key, host, PostgreSQL target, R2 bucket, timer or production
service was contacted or changed by this preparation. The owner must first
revoke the exposed R2 token and associated S3 key through the approved
Cloudflare administration path and return only the sanitized timestamp/reference.

The following local-only checks are the required preparation sequence:

```bash
bash infrastructure/backup/generate-install-manifest.sh \
  /path/to/clean/checkout /private/install.sha256
bash infrastructure/backup/generate-host-manifest.sh \
  --role signer /path/to/clean/checkout /private/signer.sha256
bash infrastructure/backup/generate-host-manifest.sh \
  --role recovery /path/to/clean/checkout /private/recovery.sha256

(cd /path/to/clean/checkout && sha256sum --check /private/install.sha256)
(cd /path/to/clean/checkout && sha256sum --check /private/signer.sha256)
(cd /path/to/clean/checkout && sha256sum --check /private/recovery.sha256)
bash -n infrastructure/backup/*.sh infrastructure/backup/lib/*.sh
```

The lock readback remains an external owner action. After the bucket is approved,
write the sanitized JSON output of the documented
`wrangler r2 bucket lock list` command to a private file, then run:

```bash
node infrastructure/backup/verify-r2-lock-readback.mjs /private/r2-lock-readback.json
```

The verifier makes no network call and accepts only the two enabled
`maxAgeSeconds: 172800` rules for `prod/postgres/` and `prod/config/`. Do not
treat the repository policy file as evidence that the live bucket is locked.

The PostgreSQL preflight remains a separate approved read-only host action:

```bash
BACKUP_PG_HOST='<approved-postgres-socket-or-host>' \
BACKUP_PG_DB=truevine_voice \
BACKUP_PG_ROLE=truevine_backup \
bash infrastructure/backup/postgres-preflight.sh
```

Do not run that command from an unapproved workstation or against a shared
database. It must return the exact PostgreSQL 18 version, non-superuser
read-only privileges and a successful discarded `pg_dump --schema-only`.

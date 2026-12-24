# Encrypted production backups

W1-10 remains **In Progress**. The application deployment ships the reviewed
source. Installation, storage provisioning, key generation and timers require
owner approval. Follow the [production activation runbook](../../docs/runbooks/production-backup-activation.md).

The nightly systemd service is scheduled for 02:00 UTC.
It uses native PostgreSQL 18 with a dedicated read-only login, private staging,
and a root-owned tool installation pinned independently of PM2 and application
releases. Production receives a public age recipient only.

Each recovery point consists of three age-encrypted objects. The manifest,
published last, records source PostgreSQL version evidence and binds archive
sizes and checksums to the selected timestamp and database. The service checks
the remote ciphertext against its local ciphertext before reporting success.

The ordinary `BACKUP_STORE=local` backend is a plaintext-manifest simulation
used by development tests. The proposed one-time workstation procedure uses
`BACKUP_STORE=local-encrypted` instead; it keeps the filesystem store but
encrypts and verifies the manifest as well. This is not a replacement for the
approved off-host W1-10 destination or evidence that W1-10 is complete.

| Prefix           | Object                          |
| ---------------- | ------------------------------- |
| `prod/postgres/` | `<timestamp>.dump.age`          |
| `prod/config/`   | `config-<timestamp>.tar.gz.age` |
| `prod/postgres/` | `<timestamp>.manifest.json.age` |

The configuration bundle includes the reviewed nonsecret deployment and host
recovery inventory. Essential secrets are recovered from separate custody.
Native Redis carries coordination state. The configuration backup does not
treat Redis data as the source of record. Docker fixture support exists for
GitHub-hosted tests and isolated recovery only.

## Activation preparation

- `r2-lock-rules.json` is the non-secret two-day lock policy for both backup
  prefixes.
- `r2-signer.json.example` is the placeholder-only signer configuration
  template. `r2-signer-policy.json` records the exact bucket-scoped parent
  permission and exact-object temporary credential contract. Never replace
  placeholders with credentials in the repository.
- The parent R2 token is Object Read & Write because that is Cloudflare's
  bucket-scoped parent permission for local temporary-credential signing; it
  stays only on the signer. Production receives no parent token and receives
  only exact-object `PutObject`/`GetObject` temporary credentials.
- `generate-install-manifest.sh` creates the checksum manifest for the
  independently installed backup artifact.
- `postgres-preflight.sh` performs the approved read-only role, version,
  privilege and `pg_dump --schema-only` checks.
- `backup-alert-contract.json` defines the non-secret freshness failure
  contract and synthetic-test label; the alert route remains owner-approved
  configuration.

Use these artifacts with the
[production activation runbook](../../docs/runbooks/production-backup-activation.md)
only after the external bucket, signer, custody and recovery approvals exist.

## Independent host automation

The prepared [independent-host provisioning runbook](../../docs/runbooks/backup-host-provisioning.md)
documents the plan-first, approval-bound scripts:

| Script                         | Purpose                                                            |
| ------------------------------ | ------------------------------------------------------------------ |
| `provision-host.sh`            | Harden a dedicated AMD64/ARM64 signer or recovery host             |
| `generate-host-manifest.sh`    | Create a role-specific non-secret artifact manifest                |
| `install-backup-role.sh`       | Install reviewed tooling and private role files by path            |
| `install-signer-ssh-client.sh` | Install production's pinned signer SSH boundary without connecting |
| `accept-backup-host.sh`        | Read-only host, SSH, firewall and file-permission acceptance       |
| `measure-host-capacity.sh`     | Read-only recovery capacity calculation with safety margin         |

All mutating scripts require `--apply` plus an expiring owner approval record.
They do not provision cloud resources, create credentials, enable backup timers
or contact R2 during preparation.

The approved retention target is the union of 14 daily, 4 weekly and 3 monthly
points, pending reconciliation with authoritative Section 31. The off-host
retention operator selects the newest complete point in each distinct UTC day,
ISO week or UTC month. Read-only inventory planning and application are
documented in the activation runbook. R2 lifecycle age rules do not encode this
selection.

Daily freshness checks reject unreadable, malformed, future, failed and stale
status records. Weekly verify-only recovery downloads, authenticates, hashes
and inspects both archives. It fails if the approved client cannot list the
PostgreSQL archive. The actual drill runs separately in an isolated recovery
environment with the [W6-03 integrity checks](../../docs/w6-03-restore-drill.md).

Use the GitHub Actions PostgreSQL restore integration workflow for the
`npm run test:backup` and isolated restore suites.

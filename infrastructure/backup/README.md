# Encrypted production backups

W1-10 remains **In Progress**. The application deployment ships the reviewed
source. Installation, storage provisioning, key generation and timers require
owner approval. Follow the [production activation runbook](../../docs/runbooks/production-backup-activation.md).

The nightly systemd service runs at 02:00 UTC with a five-minute jitter window.
It uses native PostgreSQL 18 with a dedicated read-only login, private staging,
and a root-owned tool installation pinned independently of PM2 and application
releases. Production receives a public age recipient only.

Each recovery point consists of three age-encrypted objects. The manifest,
published last, records source PostgreSQL version evidence and binds archive
sizes and checksums to the selected timestamp and database. The service checks
the remote ciphertext against its local ciphertext before reporting success.

| Prefix | Object |
| --- | --- |
| `prod/postgres/` | `<timestamp>.dump.age` |
| `prod/config/` | `config-<timestamp>.tar.gz.age` |
| `prod/postgres/` | `<timestamp>.manifest.json.age` |

The configuration bundle includes the reviewed nonsecret deployment and host
recovery inventory. Essential secrets are recovered from separate custody.
Native Redis carries coordination state. The configuration backup does not
treat Redis data as the source of record. Docker fixture support exists for
GitHub-hosted tests and isolated recovery only.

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

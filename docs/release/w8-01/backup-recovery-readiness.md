# W8-01 Backup and Recovery Readiness

## Existing implementation

- Backup: `infrastructure/backup/backup.sh`.
- Freshness monitoring: `infrastructure/backup/monitor-backup.sh`.
- Retention planning: `infrastructure/backup/plan-retention.sh`.
- Restore: `infrastructure/backup/restore.sh`.
- CI integration: `.github/workflows/restore-integration.yml`.
- Activation: `docs/runbooks/production-backup-activation.md`.
- Recovery: `docs/runbooks/postgres-redis-recovery.md`.

## Readiness checklist

| Item | Evidence | Status |
|---|---|---|
| Automated backups | `backup.sh` | Implemented |
| Backup schedule | Runbook and timer configuration | Activation pending |
| Encryption | age-based encryption in `backup.sh` | Implemented |
| Checksums | Backup manifest and verification | Implemented |
| Retention | `plan-retention.sh` | Implemented |
| Access controls | R2/S3 and key custody docs | Approval pending |
| Restore procedures | `restore.sh`, recovery runbook | Implemented |
| Isolated restore evidence | Restore integration workflow | CI evidence only |
| Measured recovery time | Restore script timing | Not evidenced in production |
| Wallet and ledger integrity | Integrity SQL in restore path | Implemented, not accepted |
| Campaign and recipient integrity | Integrity SQL in restore path | Implemented, not accepted |
| Cross-tenant integrity | Tenant isolation tests and restore checks | Partially evidenced |
| Recovery objectives | Runbook states RTO/RPO pending authoritative §31 | Not accepted |

## Required before acceptance

- Owner-approved activation.
- One encrypted production backup.
- Verify-only and isolated restore evidence.
- Checksums, durations and integrity results.
- Signed acceptance.

# Production PostgreSQL and Redis recovery

The production VPS uses native PostgreSQL 18.7, native Redis and PM2 on Ubuntu.
The deploy system maintains immutable releases under `/var/www/TruevineVoice`.
Record effective version and extension evidence during activation and recovery.
The production host does not require a container runtime.

Use the [activation runbook](production-backup-activation.md) to install the
nightly encrypted PostgreSQL backup and daily freshness monitor. Use the
[W6-03 drill](../w6-03-restore-drill.md) on an owner-approved separate recovery
host to verify an encrypted production point and prove isolated data integrity.
The drill never connects a restore command to production.

## Rebuild after complete VPS loss

1. Identify the selected recovery point and record its timestamp, ciphertext
   checksums and verified PostgreSQL versions. Restore into an approved
   isolated PostgreSQL instance first and record integrity and duration.
2. Rebuild an approved replacement Ubuntu host from trusted packages. Recreate
   native PostgreSQL roles, extensions and settings using the reviewed host
   inventory. A database-level logical dump does not include cluster roles or
   the complete server configuration. Apply permissions as an approved
   provisioning operation. Restore onto the separately approved replacement
   database after change control confirms its identity and isolation.
3. Install native Redis with approved networking, authentication and durability
   settings. Rebuild BullMQ coordination from PostgreSQL using the application's
   approved idempotent replay and reconciliation procedure. Keep the worker and
   provider dispatch disabled until pending work, attempts and idempotency have
   been reconciled. A historic queue snapshot may contain work already performed.
4. Deploy the approved compatible release through CI/CD and restore private app
   configuration from custody. Confirm migrations against the restored inventory.
   An application rollback changes application code. Schema rollback and
   production data replacement are separately approved operations.
5. Check native dependencies and PM2 processes, then verify the portal, API
   health and authorized non-mutating integrity checks before traffic cutover.
   Keep provider dispatch gated until its owner authorizes reopening it.

## Recover application keys and essential secrets

Maintain an inventory mapping each recovery-critical secret to its version,
vault record, custodian and rotation procedure. Use a vault and recovery
procedure accessible if the VPS and its local credential files are lost.
Keep the recovery age identity and application key custody independently
recoverable and retain protected offline copies.

Escrow the original bytes and versions of keys used to encrypt persisted
provider credentials and other database fields. Include payment and voice
provider credential encryption keys identified by the approved release, and
any separately managed storage encryption keys needed for existing objects.
Verify via approved non-dispatching decrypt checks in isolation. Rotating a
key without migration cannot recover existing ciphertext. Reissue replaceable
database, Redis, deployment and provider credentials according to their
incident procedures. Rotate token-signing credentials when invalidating old
sessions is part of the incident response.

Inject secrets from the approved vault into protected service configuration.
Keep the app runtime stopped during secret installation. Capture only
metadata and nonsecret results in the drill evidence. Never copy production
dotenv files, private keys, provider credentials, database rows or session
tokens into GitHub or the report.

**Acceptance pending.** A successful isolated logical restore is one
recovery proof. Record the actual restore duration and total recovery duration,
including access to custody and preparation, then compare with the authoritative
Section 31 requirements when supplied.

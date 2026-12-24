# ADR 0044 — Temporary migration-safety recovery workstation

- **Status:** Proposed; not in force
- **Date:** 2026-12-24
- **Preparation authorization:** `TV-MVP-RECOVERY-20261224-001`

## Context

ADR 0011 requires verified backup and recovery evidence before a production
migration. The recovered Section 31 workplan separately requires W1-10 nightly
encrypted off-server backups and W6-03 isolated recovery with wallet and
campaign integrity evidence. The current W1-10 and W6-03 records remain
**deferred and incomplete**.

The owner has deferred Cloudflare R2 and additional cloud infrastructure. An
existing Windows workstation with Docker Desktop is available for a one-time
migration-safety rehearsal and recovery point. It is not a durable backup
service, an independent recovery host, or evidence of an RTO/RPO target.

This proposal records a narrowly scoped policy option. The preparation
authorization permits diagnostics and review only; it does not adopt this ADR,
authorize production data access, authorize a migration, or authorize
deployment.

## Decision proposed

For one explicitly named release and migration, a temporary migration-safety
exception may be used only after the owner and independent technical/security
reviewers accept the evidence and residual risk. The exception is limited to
the migration decision. It does not change the full W1-10 or W6-03 acceptance
criteria.

The exception must not add a deployment bypass. The existing exact-SHA CI
checks, migration allow-list, protected `production` environment, explicit
migration approval, `authorize_production=true`, and deployment executor remain
mandatory.

## Required evidence

The release record must contain only sanitized metadata and must link to
privately retained evidence for:

1. the current production migration ledger, schema baseline, available
   capacity, table size and active lock/activity preflight;
2. a fresh PostgreSQL 18 custom-format dump taken before the migration;
3. encryption with `age` before any transfer from production;
4. the ciphertext and manifest checksums at creation and after transfer;
5. a recovery identity held separately from the backup copy and never placed in
   GitHub, the repository, production, logs or chat;
6. verify-only decryption, checksum and archive-readability checks;
7. a populated restore into a uniquely labelled PostgreSQL 18.7 container using
   `--network none`;
8. the exact candidate migration applied to that restored copy, with successful
   restore-forward evidence;
9. zero wallet/ledger, campaign, organization, tenant and foreign-key
   integrity findings;
10. measured capacity, decryption, restore, integrity and cleanup durations;
11. current production health before and after the non-mutating drill; and
12. preservation of the current READY release and a separately verified
    rollback baseline.

The owner workstation must use WSL2 or another verified Linux environment for
the POSIX tooling. The internal `docker-desktop` distribution is not an
operator recovery environment. Docker Desktop's Linux engine, the pinned
PostgreSQL image, available memory, free space, BitLocker state, and the
private storage location must be recorded before use. The encrypted recovery
copy must not be placed in a cloud-synchronised folder.

The documented capacity floor is 20 GiB free disk, one CPU, 2 GiB available
memory and 250,000 free inodes. A smaller workstation is a no-go unless a
technical reviewer approves a measured alternative without weakening the
integrity or cleanup requirements.

## Migration-specific boundary

The proposed release is:

- release SHA `4d0fe5e187b90e0674e4258efe9f941a65a3e9d2`;
- migration `20261223190000_platform_tariff_creator`;
- SQL SHA-256
  `CE0E81337AD7829B89B30CDC185AF9F95F57CC6F23771C2ACCE53FD2AAC52E69`;
- preserved immediate rollback baseline
  `c3aa7a06f05017f567b4b7e95344e20877fb8358`.

The migration is transactional but takes table locks, drops the previous
creator foreign key, backfills a new provenance column, adds foreign keys and
creates an index. A code rollback does not reverse committed SQL. A failed or
ambiguous migration therefore requires private inspection and the separately
approved recovery procedure; it must never be resolved, reset or retried
blindly.

After deployment, verification is limited to the deployed SHA, health,
migration status, Platform Owner draft tariff creation, actor attribution,
identical retry behavior and Campaigns draft/readiness behavior. It must not
approve a commercial tariff, mutate a wallet, invoke a provider or place a
call.

## Local storage implementation condition

The repository's `local` backup store remains a test/simulation backend. The
temporary procedure uses the separate `local-encrypted` store, which publishes
the database dump, configuration archive and manifest as age-encrypted objects
and verifies their readback. A plaintext database dump, plaintext
configuration archive, plaintext manifest or ad-hoc copy is a no-go.

## Approvals required

This proposal requires all of the following, recorded separately:

1. **Platform Owner:** accepts the one-time scope, residual workstation risk,
   absent RTO/RPO guarantee and continued incomplete W1-10/W6-03 status.
2. **Tech Lead/DevOps:** approves the migration SQL review, exact checksums,
   restore-forward rehearsal, integrity output, capacity and rollback plan.
3. **Security reviewer:** approves BitLocker/storage state, WSL2/Docker
   isolation, age-key custody, plaintext cleanup limitations and the absence of
   synchronised storage.
4. **Protected production reviewer:** approves the normal GitHub production
   environment deployment after all evidence exists.

The migration authorization is a separate approval and must be current at
dispatch time. This ADR does not grant it.

## Expiry and non-reuse

The exception, if accepted, applies to one release SHA and one named migration
only. It expires after that deployment decision, after the release SHA or
migration changes, or when any preflight, checksum, restore, integrity,
capacity, cleanup or approval result differs from the reviewed evidence.

## Consequences

This proposal provides a proportionate one-time migration safeguard without
Cloudflare R2, new cloud infrastructure or paid services. It leaves
substantial residual risk: no automated nightly schedule, external freshness
alert, durable retention operator, independent Linux recovery host, full
disaster recovery custody or authoritative RTO/RPO evidence. Those gaps are
deliberately not relabelled as passed work.

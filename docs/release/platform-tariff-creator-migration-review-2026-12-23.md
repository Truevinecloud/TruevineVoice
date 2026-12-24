# Platform tariff creator migration review package

**Migration:** `20261223190000_platform_tariff_creator`
**Status:** reviewed for controlled deployment; production execution has not run
**Allow-list:** present in `infrastructure/migrations-reviewed.json`
**Production data mutation:** none

This package records the SQL, compatibility, recovery and disposable rehearsal
evidence for the migration. It does not itself dispatch the production workflow
or approve commercial pricing.

## SQL review

Canonical migration SQL SHA-256:

`CE0E81337AD7829B89B30CDC185AF9F95F57CC6F23771C2ACCE53FD2AAC52E69`

The migration performs these operations, in one Prisma migration transaction:

1. drops the old `(organization_id, created_by_user_id)` membership foreign key;
2. adds nullable `created_by_membership_user_id`;
3. backfills that column from the existing `created_by_user_id`;
4. adds a required `created_by_user_id -> users(id)` foreign key;
5. adds the nullable composite
   `(organization_id, created_by_membership_user_id) -> memberships` foreign key;
6. adds an organization/membership-provenance index.

There is no tariff deletion, approval-state change, wallet mutation, campaign
change, ledger change, enum change or provider change. Existing rows retain
their primary keys, actor ids and state. The backfill is safe for the deployed
schema because every existing tariff already satisfied the old composite
membership foreign key; the new column is populated with that same membership
user id.

## Invariants

- **Creator identity:** every tariff creator remains a real `users` row.
- **Tenant provenance:** organization-authority writes populate the composite
  membership provenance column, which the database checks against the tariff's
  organization.
- **Platform provenance:** platform-authority writes leave membership provenance
  null while retaining the real platform actor and recording `scope = PLATFORM`
  in the audit event.
- **Tenant ownership:** the tariff still has a required organization foreign key
  and organization-scoped composite identity.
- **Deletion behavior:** both creator relationships use `RESTRICT`; no creator
  or membership deletion can silently erase provenance.

The nullable composite FK is intentional: PostgreSQL permits the null platform
provenance value, while any non-null membership provenance must match the same
organization.

## Locking and recovery

`ALTER TABLE` constraint/column changes and the full-table backfill require
table locks. The migration is transactional, so a statement failure rolls back
the migration transaction. The deployment executor applies its configured
PostgreSQL lock timeout while waiting, but that does not bound the duration of
the backfill once it has acquired its locks. The production operator must
inspect table size and active database activity immediately before dispatch and
stop for unexpected blocking or duration.

There is no automatic down migration. A code rollback leaves this additive
schema in place and must use a release compatible with it. An ambiguous
`prisma migrate deploy` result must be inspected privately; do not reset,
resolve, hand-edit or blindly retry the migration. Database restoration is a
separate supervised recovery decision and is not part of code rollback.

## Disposable evidence

The full migration chain was applied to an isolated PostgreSQL instance on
`127.0.0.1:55435`, and the populated legacy backfill was separately rehearsed:

- 53 prior migrations applied successfully;
- one legacy approved tariff was inserted before this migration;
- after migration, tariff count remained `1`;
- creator actor preservation was `1/1`;
- membership backfill was `1/1`;
- approved state preservation was `1/1`;
- both new foreign keys were present.

The tariff P0 rehearsal on that isolated database also verified:

- platform draft creation and approval;
- real platform actor attribution with null membership provenance;
- tenant membership provenance;
- cross-tenant membership FK rejection;
- identical retry returning the original draft id;
- two successful platform audit events with `scope = PLATFORM`;
- campaign pricing status `estimated`;
- exact UGX total `(500 + 5,000 * 60) * 2 = 601,000` minor units.

No production database, wallet, campaign, provider call or paid operation was
used by these rehearsals.

## Controlled-release conditions

The migration is allow-listed for the protected deployment workflow. Production
execution still requires the workflow's exact-main-SHA check, successful hosted
CI for that exact SHA, the protected production environment review, current
backup/recovery evidence and the explicit conditional authorization input.
After deployment, verify the live SHA, migration status, API health and the
platform tariff interface. Do not approve a commercial tariff, change wallet
balances or initiate calls as part of verification.

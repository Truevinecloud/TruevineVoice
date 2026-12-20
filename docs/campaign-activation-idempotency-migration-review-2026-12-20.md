# Campaign activation idempotency migration review package

**Migration:** `20261220090000_campaign_activation_idempotency`
**Status:** prepared for independent review; **not approved for production**
**Production execution:** none
**Allow-list entry:** intentionally absent from
`infrastructure/migrations-reviewed.json`

This package is a review aid for the additive migration introduced by ADR 0042.
It does not authorize a deployment, a production migration, or a live call.

## SQL review

Canonical migration SQL SHA-256:

`812C2D406970BE66949464F61A1FE9C509D85B4DF4BBA97B543B12ABF7705CED`

The migration:

1. adds nullable `campaign_executions.idempotency_key VARCHAR(200)`;
2. adds a unique `(organization_id, idempotency_key)` index; and
3. adds a check allowing either `NULL` or a trimmed key between 1 and 200
   characters.

It contains no `DROP`, `DELETE`, `UPDATE`, `TRUNCATE`, backfill, data rewrite,
enum change, foreign-key change, or financial-ledger change. Existing execution
rows remain valid because the new column is nullable. PostgreSQL unique indexes
permit multiple `NULL` values, while duplicate non-null keys are rejected within
an organization and the same key remains valid in another organization.

## Compatibility and operational risk

The currently deployed application can read and write the existing execution
columns while this migration is pending. The new application writes the key only
for newly authorized activations and treats historical `NULL` keys as
replay-only. The migration therefore follows an expand/contract shape and does
not require a simultaneous data backfill.

The unique index is built on the existing `campaign_executions` table without
`CONCURRENTLY`. The release operator must inspect table size and active locks
before any supervised production execution and stop if the lock window is not
safe. The deployment workflow applies reviewed migrations before application
activation; a failed migration may leave partial schema state and requires
private inspection of the Prisma ledger and schema. It must not be blindly
retried, resolved, reset, or hand-edited.

There is no automatic down migration. Code rollback is safe only as a code
rollback and leaves the additive column, check, and index in place. SQL rollback
would require a separately approved backup/restoration decision; it must not be
performed as part of a normal code rollback.

## Disposable evidence

The migration was replayed against the isolated disposable PostgreSQL instance
after the prior migration chain and passed the compatibility rehearsal:

- 52 prior migrations replayed successfully;
- legacy execution rows remained insertable with a nullable key;
- the same key was accepted in different organizations; and
- the same key was rejected within one organization.

The real activation integration also persisted one execution, published one
BullMQ job, and replayed the activation without creating a second execution or
job identity. These checks are disposable-environment evidence only and are not
production approval.

## Independent reviewer checklist

- [ ] Review the SQL above line by line against the checked-in file.
- [ ] Re-run the complete migration chain on a disposable PostgreSQL instance.
- [ ] Confirm Prisma schema parity and the nullable/unique/check constraints.
- [ ] Review the expand/contract compatibility argument against the deployed
      application baseline.
- [ ] Review lock impact and the supervised production execution plan.
- [ ] Review current backup and restore evidence for the target environment.
- [ ] Record independent approval for this exact migration and release.
- [ ] Add the migration to `infrastructure/migrations-reviewed.json` only in
      that independently reviewed change.

Until the checklist is independently completed, this migration must remain absent
from the allow-list and production deployment must remain blocked.

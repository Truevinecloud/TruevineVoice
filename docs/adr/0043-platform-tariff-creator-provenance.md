# ADR 0043: Platform tariff creator provenance

- Status: accepted
- Date: 2026-12-23

## Context

Platform tariff administration intentionally permits a Platform Owner to create
a tenant-owned tariff without holding a customer membership. The original
`voice_tariffs` foreign key required `(organization_id, created_by_user_id)` to
exist in `memberships`, so the authorized platform route failed at the database
constraint even though the actor was a valid `users` row.

Simply replacing the composite foreign key with a bare user foreign key would
allow a tariff's creator to be unrelated to its organization. That would weaken
the tenancy invariant used by other organization-owned resources.

## Decision

`VoiceTariff.createdById` always references `users`, preserving the real actor
for both customer and platform authority. Organization-authority writes also
populate `createdByMembershipUserId`, whose `(organization_id,
created_by_membership_user_id)` composite foreign key references `memberships`.
Platform-authority writes leave that membership provenance column null.

Existing tariffs are backfilled from `created_by_user_id`; no tariff, approval
state, wallet entry, campaign record, or financial history is changed.

Identical draft retries by the same actor, organization, authority scope, and
normalized tariff values are serialized with a PostgreSQL transaction-scoped
advisory lock and return the original draft id. No paid-operation idempotency
table is introduced for this administrative mutation.

## Consequences

- Platform Owner draft creation works without a synthetic customer membership.
- Organization-created tariffs remain linked to the creator's membership at the
  database boundary.
- Audit events continue to use the real actor and `scope = PLATFORM` for
  platform mutations.
- The migration must be reviewed and allow-listed before any protected
  production deployment.

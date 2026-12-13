# ADR 0035: Phase D user, role and permission management

- Status: accepted for Phase D implementation
- Date: 2026-12-13

## Decision

Phase D reuses the existing identity, membership, fixed platform-role,
organization custom-role, session and audit contracts. Platform Owner actions
use the existing owner-only `platform:admin:manage` boundary; no platform role
or organization membership is treated as a blanket bypass.

Customer users remain global identities. Organization membership and custom-role
assignment are always addressed by the composite `(organizationId, userId)`
identity. Platform projections may query across organizations only through
explicit Platform Owner routes that project organization names and roles.

Custom roles gain nullable `archived_at` and `archived_by_user_id` columns.
Existing roles remain active after migration. An assigned custom role cannot be
archived. Restoration is explicit, organization-scoped, audited, and never
recreates previous assignments. Built-in roles remain registry-defined and
cannot be archived, edited or deleted.

Password reset and invitation responses never expose passwords, raw reset tokens
or raw invitation tokens. Sensitive mutations require CSRF, rate-limiting,
confirmation at the UI boundary, a reason, and immutable audit evidence. The
last active platform owner and each organization owner remain protected inside
the transaction that performs the mutation.

## Consequences

- The migration is additive and must be included in the reviewed migration
  allow-list before deployment.
- The permission registry remains the source of truth; database rows store
  assignments only.
- Platform Owner management is read-only during production acceptance. No real
  user, membership, role, invitation, session or permission mutation is used as
  acceptance evidence.
- Custom-role archive and restore are available only for roles with no active
  assignments and do not silently restore membership grants.

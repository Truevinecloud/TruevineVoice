# ADR 0039: Manual onboarding database invariants

- Status: Accepted for Phase C implementation
- Date: 2026-12-16
- Supersedes: the owner-invitation and ownerless-organization assumptions in ADR
  0010 for the manual-onboarding flow

## Decision

Manual onboarding creates a `PENDING_ACTIVATION` organization with a billing
profile and one `OWNER` invitation. It is valid for that organization to have
zero memberships while the invitation is outstanding. Acceptance creates the
first owner membership and changes the organization to `ACTIVE` in the same
transaction.

The database continues to enforce at most one owner through the existing unique
index. Deferred checks require exactly one owner for every non-pending
organization and permit only zero or one owner while an organization is
pending. An active organization cannot be returned to an ownerless state.

The invitation-origin trigger continues to require a tenant member for ordinary
tenant invitations. An active `PLATFORM_OWNER` is the explicit platform-scoped
exception for issuing the initial owner invitation before the first membership
exists. Route-level platform permission checks remain the authorization boundary;
the trigger only protects the database invariant.

## Consequences

- The migration is forward-only and must be reviewed before production
  deployment.
- The onboarding transaction remains atomic: a failed invitation or audit write
  rolls back the organization and billing profile.
- Owner invitation acceptance remains the only path that activates a pending
  organization.
- No platform administrator is inserted as a customer-organization member.

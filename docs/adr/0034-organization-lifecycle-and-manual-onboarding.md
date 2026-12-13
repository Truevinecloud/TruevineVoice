# ADR 0034: Organization lifecycle and manual onboarding

- Status: accepted for Phase C implementation
- Date: 2026-12-13

## Decision

Organizations have four explicit states: `PENDING_ACTIVATION`, `ACTIVE`,
`SUSPENDED`, and `ARCHIVED`. Existing rows migrate to `SUSPENDED` when
`suspended_at` is set and otherwise remain `ACTIVE`.

`ARCHIVED` is reversible logical closure. It never deletes tenant data,
wallet entries, financial obligations, invitations, or audit history.
Restoration is explicit and returns an organization to `SUSPENDED` or
`PENDING_ACTIVATION`; it never restarts campaigns, releases jobs, or activates
providers.

Manual onboarding creates the organization in `PENDING_ACTIVATION`, creates a
zero-balance billing profile, and issues the existing seven-day, single-use
owner invitation. The owner invitation is the only invitation that may
transition a pending organization to `ACTIVE` after acceptance/activation.
Public registration settings are not consulted or changed.

Platform organization mutations use explicit permissions:
`platform:tenant:create`, `platform:tenant:read`, `platform:tenant:update`,
`platform:tenant:suspend`, `platform:tenant:archive`, and
`platform:tenant:onboard`. No tenant membership or blanket bypass is used.
Every mutation is transactionally audited with actor, target, previous state,
new state, and reason.

Onboarding requires an `Idempotency-Key`. It stores only the invitation token
digest; the raw token is sent once and is never returned by the API. Existing
identities require explicit selection and are never silently reassigned.

## Consequences

- The migration is expand-only and must be reviewed in
  `infrastructure/migrations-reviewed.json` before any production deployment.
- Existing support/billing/audit projections must expose the four-state
  lifecycle rather than deriving status solely from `suspended_at`.
- Email delivery failure does not roll back a committed organization or
  invitation; the invitation remains recoverable through resend/revoke.
- Permanent deletion, plans, subscriptions, invoices, and payment settlement
  remain outside Phase C.

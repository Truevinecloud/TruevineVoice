# ADR 0036: Platform-administrator invitations

- Status: accepted for Phase D
- Date: 2026-12-13

## Context

Platform administrators are identity-scoped Truevine operators, not members of
a customer organization. Reusing the tenant `Invitation` row would blur tenant
isolation and allow a customer invitation path to delegate platform authority.

## Decision

Platform Owner-only invitation endpoints use a dedicated
`PlatformAdminInvitation` model. The model stores a SHA-256 token digest, an
approved fixed `PlatformRole`, delivery state and sanitized delivery failure
code. Tokens are single-use and valid for seven days. Creating or resending an
invitation supersedes all outstanding invitations for the normalized email.

The invitation email uses the existing `EmailSender` abstraction but a separate
template and acceptance route. It never includes credentials in logs or API
responses. A delivery failure leaves the durable invitation visible as failed
and supports resend.

Acceptance verifies the emailed bearer token and either:

1. creates a new identity with a password supplied over the TLS-protected
   acceptance form, or
2. requires an already authenticated, active, verified identity with the
   invited email.

Role assignment and invitation consumption commit in one transaction. No
platform privilege exists before that transaction succeeds. Existing users are
never duplicated. The fixed role registry supplies the permission preview; no
platform custom-role system is introduced.

All create, send/failure, revoke and acceptance events use the immutable
identity audit trail. The existing last-owner protections remain authoritative
for revocation, suspension and role changes.

## Consequences

- Public customer registration is not involved.
- Platform invitation state is not tenant-owned and is not exposed through
  customer organization invitation APIs.
- An existing user must sign in before accepting, which provides identity
  verification without exposing password material to the invitation endpoint.
- An invitation delivery failure is operationally visible without recording
  provider response bodies or tokens.

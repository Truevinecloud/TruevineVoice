# ADR 0028 — Narrow Admin access to voice-provider configuration

Status: Accepted for implementation; provider activation remains withheld

## Context

ADR 0027 registered `VoiceProvidersModule` but deliberately left the Next.js
Admin proxy allowlist unchanged. PR #141 made the existing Voice Providers page
reachable from Admin settings navigation, but the page's API request is blocked:
`GET /admin/api/platform/voice-providers` returns `404`, so the configuration
form never renders. The API route itself is already protected by
`SessionGuard`, `PlatformGuard`, and `platform:technical:write`, which only
`PLATFORM_OWNER` holds.

Africa's Talking documents application credentials as an `apiKey` request header
plus a `username` query field on `GET /version1/user`, and a response containing
`userData.balance`. The deployed service checked `UserData.balance`, so a valid
credential would be reported as `unavailable`.

## Decision

The Admin proxy allowlist is extended by exactly three routes:

- `GET /platform/voice-providers`
- `PUT /platform/voice-providers/(SANDBOX|PRODUCTION)`
- `PUT /platform/voice-providers/(SANDBOX|PRODUCTION)/connection`

`PUT /platform/voice-providers/(SANDBOX|PRODUCTION)/activation` remains blocked
at the proxy. No Admin request can activate a provider as part of this decision.

Authorization remains at the API boundary. The proxy is a route surface, not an
authorization mechanism. Only a Platform Owner can list, save, or test provider
credentials. Saving a credential resets verification; testing records only the
outcome (`verified`, `rejected`, or `unavailable`) and never returns or logs the
secret. `VOICE_CREDENTIAL_ENCRYPTION_KEY` must come from the approved production
secret manager; there is no fallback key. Production configuration also requires
the provider-issued voice number.

The connection check uses the documented `apiKey` header and accepts the
documented `userData.balance` response. The legacy `UserData.balance` casing is
accepted for compatibility with earlier fixtures. Voice routing, outbound
dispatch, callbacks and billing remain unavailable.

## Consequences

- A Platform Owner can save Africa's Talking credentials and run Test Connection
  from the deployed Admin page.
- Credentials remain encrypted at rest, are never returned by an endpoint, and
  are written through the existing audited service transaction.
- Activation needs a separate, explicit decision; the proxy test asserts that
  the activation route stays outside the allowlist.
- `VOICE_CREDENTIAL_ENCRYPTION_KEY` is a production prerequisite. If it is
  absent or malformed, saves and tests fail closed with `503` and make no
  outbound provider request.
- Tests cover the allowed routes, the blocked activation route, body and CSRF
  forwarding, and both documented and legacy credential-check response shapes.

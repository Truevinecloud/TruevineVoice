# ADR 0026 — Fail-closed worker commercial registration

Status: accepted for implementation; production activation approval withheld

## Context

The worker already contains campaign dispatch, durable callback processing and
usage settlement code, but the root worker module registered only configuration,
Redis and health. Registering these modules is necessary before their behaviour
can be exercised, yet no approved tariff, charging authorization or live
provider account is part of this repository. Enabling them by default would
create a path to billable calls, wallet debits and provider side effects without
an explicit decision.

## Decision

Register the commercial worker modules, but keep every paid or provider path
disabled unless an explicit gate is satisfied:

- Campaign execution resolves to `disabled` in production regardless of
  `CAMPAIGN_EXECUTION_MODE`; isolated modes continue to validate their exact
  database, Redis and queue targets.
- A disabled processor creates no BullMQ worker and performs no database read
  or call initiation.
- Durable callback processing is created only when
  `VOICE_CALLBACK_DATABASE_URL` is present. Callback clearance and usage
  settlement are separate: no wallet or ledger write occurs unless
  `VOICE_USAGE_BILLING_AUTHORIZED=true`.
- The real provider adapter is constructed only when `AT_VOICE_PROVIDER=true`
  and the complete credential set is present. Missing credentials fail at
  configuration load rather than falling back to a live provider or a secret.
- Synthetic receipt settlement is rejected in production even if charging is
  otherwise authorized.
- Queue metrics and observability remain read-only and are registered with the
  processors so failures are reported without becoming authoritative business
  state.

## Consequences

- Production startup succeeds with all commercial side effects inert.
- Enabling paid work remains an explicit operational change with visible
  configuration, not an implicit consequence of deployment.
- Unit tests can prove the gates and registration using injected fakes; no
  Redis or PostgreSQL instance is required.
- Real payment collection, provider activation and live job enqueueing remain
  out of scope until separately approved.

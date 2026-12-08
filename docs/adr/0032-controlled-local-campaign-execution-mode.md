# ADR 0032 — Controlled local campaign execution mode in production

Status: accepted for implementation; requires explicit operator opt-in per deployment

## Context

ADR 0026 established fail-closed worker commercial registration and stated that
campaign execution resolves to `disabled` in production regardless of
`CAMPAIGN_EXECUTION_MODE`. That prevented any accidental paid/provider work.

A controlled live campaign requires the worker to consume campaign execution jobs
in production while preserving every commercial and safety safeguard.

## Decision

Allow `CAMPAIGN_EXECUTION_MODE=local` in production as an explicit opt-in only.
All other execution modes remain blocked in production (`w402-test`,
`w601-test`, and unknown values resolve to `disabled`). The default remains
`disabled` everywhere.

This change only controls whether the worker registers a BullMQ consumer and
processes campaign execution jobs. It does NOT relax any safeguard:

- Production provider selection remains explicit (`VOICE_RUNTIME_CONFIG_ENABLED`
  stored-config path or `AT_VOICE_PROVIDER=true` legacy path) and uses the real
  provider adapter; fake adapters are never selected by this mode.
- Production voice activation authorization remains required
  (`VOICE_PRODUCTION_ACTIVATION_AUTHORIZED` in the stored-config runtime path).
- Dispatch pricing remains fail-closed: production uses
  `ExecutionSnapshotDispatchCostPolicy` (approved tariff snapshot captured at
  activation). Synthetic dispatch cost policy remains limited to isolated
  non-production fake-adapter test modes.
- Wallet reservations, insufficient-balance pause, emergency stop, campaign
  dispatch-state/epoch guards, and legacy-backfill blocking remain enforced by
  the dispatch guard/claim/processor path.
- Consent and spending-cap enforcement remain enforced at campaign
  activation/pricing; only consented, unsuppressed recipients are eligible.
- Callback authentication/verification and durable idempotent receipt handling
  remain unchanged.

## Consequences

- Operators can run a controlled production campaign by explicitly setting
  `CAMPAIGN_EXECUTION_MODE=local` together with the already-required provider,
  callback, and billing authorization configuration.
- A mistaken or absent mode still fails closed to `disabled`.
- Test/synthetic modes cannot be enabled in production.
- Any production execution still requires approved pricing snapshots, wallet
  funds, authorized provider configuration, and authenticated callbacks.

# BILL-004 voice usage pricing and charging

Status: **In Progress — Blocked.** Implementation is complete in the repository,
but production deployment and financial acceptance remain suspended. No
production tariff has been approved, no live provider call has been placed, and
no live wallet has been charged by this change.

## Implemented boundary

- Approved tariffs are versioned and copied into the immutable campaign
  execution pricing snapshot.
- A settlement quote records the fixed per-attempt charge, per-second rate,
  billed seconds, pricing version, and exact integer customer charge.
- PostgreSQL enforces:

  ```
  customer_charge_minor =
    fixed_charge_minor + rate_per_second_minor * billed_seconds
  ```

- A completed callback settles only with verified provider duration and a
  trusted pricing snapshot. Provider-reported amount is evidence only.
- Wallet debits, usage events, reservation release, and reconciliation state
  commit in one transaction. Duplicate receipt keys and duplicate quote use
  cannot create a second debit.
- Provider callback fingerprints include bounded usage evidence. Changed
  terminal evidence is durable conflict evidence, not a silent duplicate.
- Customer Billing publishes the currently effective approved voice tariff,
  shows settled voice usage with the fixed/rate formula and pricing version,
  and keeps pending/unavailable reads visibly separate from empty results.
- Customer analytics shows the authorization estimate beside actual reconciled
  customer spend; call logs expose the immutable billed-seconds, fixed-charge,
  rate and pricing-version evidence without presenting provider cost as spend.
- Platform Billing Admin shows tenant-filterable usage and
  pending/retrying/exhausted voice settlement exceptions, with the same
  immutable rating details.

## Migration

`20261217120000_voice_usage_fixed_charge_snapshot` is additive. Existing
rate-only usage rows receive a zero fixed component so their historical formula
remains valid; no usage or ledger history is updated or deleted. The migration
is listed in `infrastructure/migrations-reviewed.json` for human review and
does not authorize production execution.

## Verification

Local verification performed for this change:

- telephony callback and settlement unit tests;
- API billing and billing-admin unit/HTTP tests;
- customer and platform billing UI tests;
- API, worker, web, and admin typechecks;
- Prisma schema validation and generated client;
- telephony package build.
- `npm run test:deployment` passed its static deployment tests; Linux-only
  database/backup runtime checks reported their documented platform skips.

Disposable database E2E, hosted CI, protected deployment, production tariff
approval, provider callback delivery, live usage, and financial acceptance
remain pending and require explicit authorization. Do not submit a real call or
mutate a live wallet as part of acceptance.

The repository-wide `npm test` run reached all relevant application and
telephony suites, but exited non-zero because the Redis integration suite in
`packages/shared/src/alert-tracker-store.redis.spec.ts` could not connect to
the unavailable local Redis service. This is reported rather than suppressed.

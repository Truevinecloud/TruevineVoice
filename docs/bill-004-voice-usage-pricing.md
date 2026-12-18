# BILL-004 voice usage pricing and charging

Status: **BILL-004: In Progress — Engineering Complete, Production Acceptance
Blocked.** Engineering verification was accepted on 2026-12-18 from the hosted
CI, browser, database-integration and settlement-integrity evidence recorded in
the [engineering closure and handover](./bill-004-engineering-closure-handover-2026-12-18.md).
No production tariff has been approved, no live provider call has been placed,
and no live wallet has been charged by this change.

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

Engineering verification was accepted from the following evidence:

- PR #345 checks passed, including the billing-browser workflow; the merge
  commit is `44f745dc50c988a1397375200f92a1be703f93ef`.
- The verified current-main release candidate is
  `ea87744578bb2524131cf32d0e9ec8b8d28f5548`. Its hosted CI run
  [50331718846](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50331718846)
  passed lint/typecheck/Prisma validation, production build, Redis-backed unit
  tests, billing-browser, and Linux PostgreSQL/Redis E2E.
- Billing screenshots and browser evidence are retained in artifact
  [17225904503](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50298772694/artifacts/17225904503);
  the current-main artifact is
  [17242576868](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50331718846/artifacts/17242576868).
- Pricing, callback timestamp preservation, replay idempotency, concurrent
  exactly-once settlement and duplicate-charge prevention are covered by the
  settlement and callback-receipt tests. The hosted E2E path separately
  exercised the real NestJS/PostgreSQL/Redis integration.
- `npm run test:deployment` passed 476 tests locally, with the three documented
  Windows/Linux platform skips.

Production migration approval, independent retrospective review, W1-10
encrypted off-site backup/recovery acceptance, production authorization,
provider/tariff approval, live-call and wallet authorization, deployment and
manual acceptance remain external gates. The migration manifest is an
allow-list for review, not production execution approval. Do not submit a real
call, mutate a live wallet, run the production migration or dispatch deployment
as part of engineering verification.

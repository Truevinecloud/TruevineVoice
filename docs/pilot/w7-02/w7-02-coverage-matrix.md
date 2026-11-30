# W7-02 Measure MVP Metrics — evidence-based coverage matrix

Baseline: `b29bfbcf94484d8498feb1f0e258f830a6446df5` (current `origin/main`). Authoritative §33 is unavailable locally, so no §33 compliance claim is made.

## Classification key

- **Implemented, not integrated** — code/tests exist but are not wired into a live API/UI.
- **Partial** — reusable foundation exists; W7-02 outcome evidence is missing.
- **Blocked** — prerequisite approval or live capability is missing.
- **Missing** — no implementation or report exists.
- **Awaiting manual acceptance** — engineering readiness exists, but human acceptance is outstanding.

## Requirement matrix

| Requirement | Status | Implementation paths | Tests | Deployment / production evidence | Outstanding acceptance |
|---|---|---|---|---|---|
| Activation | Implemented, not integrated | `apps/api/src/analytics/pilot-metrics.ts` (`buildPilotMetricsReport`, provisional activation at first validated reached contact); `packages/database/prisma/schema.prisma` tenant-scoped org/user/campaign data | `apps/api/src/analytics/pilot-metrics.spec.ts` (empty period, zero denominator, synthetic exclusion, large dataset) | Code not deployed; no pilot data | Authoritative §33 definition; real onboarding and reached-contact evidence; owner acceptance |
| Time-to-value | Implemented, not integrated | `apps/api/src/analytics/pilot-metrics.ts` (`TimeToValueMetricDto`, median, p90, pending organizations) | Same spec | Code not deployed; no pilot timestamps | Authoritative boundary definition; accepted onboarding timestamps; owner acceptance |
| Top-up conversion | Partial (foundation exists) | Existing durable payment foundations: `apps/api/src/payments/top-up-integration.service.ts`, `apps/api/src/payments/top-up-reconciliation.ts`, `apps/api/src/payments/top-up-integration.controller.ts`; W7-02 calculation: `apps/api/src/analytics/pilot-metrics.ts` | Payment tests: `apps/api/test/payment-intents.e2e-spec.ts`; new spec covers failed/abandoned/reversed/duplicate top-ups | No live MTN/Airtel collection or settlement evidenced | Live provider path or explicit exclusion from pilot scope; genuine top-up records; owner acceptance |
| Repeat use | Implemented, not integrated | `apps/api/src/analytics/pilot-metrics.ts` (`RepeatUseMetricDto`, cohort output) reuses call attempts and validated reached contacts | New spec (retry deduplication, multiple organizations) | Code not deployed; no pilot activity | Authoritative retention definition; accepted campaign activity; owner acceptance |
| Spend | Partial (W5-03 foundation verified at unit level) | `apps/api/src/analytics/analytics-metrics.ts`, `apps/api/src/analytics/analytics-read-adapter.ts`, `apps/api/src/analytics/analytics.service.ts`, `apps/api/src/analytics/analytics.controller.ts`; W7-02 report: `apps/api/src/analytics/pilot-metrics.ts` | `apps/api/src/analytics/analytics-metrics.spec.ts`, `apps/api/src/analytics/analytics.wiring.spec.ts`, `apps/web/src/app/app/reports/analytics-dashboard.spec.tsx`; new W7-02 spec | W5-03 code is wired; no accepted pilot spend or production verification | Accepted pilot ledger reconciliation; owner acceptance |
| Cost per reached contact | Blocked for authoritative claim | `apps/api/src/analytics/pilot-metrics.ts` (`CostPerReachedContactMetricDto`, zero-contact null, retry deduplication, incomplete outcome handling); provider cost evidence: `analytics-read-adapter.ts` | New spec (incomplete provider data, zero reached contacts, large dataset) | No approved tariff; fail-closed dispatch policy: `apps/worker/src/reliability/dispatch-cost-policy.ts` | Approved tariff/rating source; complete provider outcome data; owner acceptance |
| Support burden | Partial (telemetry exists) | `apps/api/src/support/support.service.ts`, `apps/api/src/support/prisma-support.store.ts`, `apps/api/src/support/support.controller.ts`; W7-02 aggregation: `apps/api/src/analytics/pilot-metrics.ts` | Support tests: `apps/api/src/support/*.spec.ts`, `apps/api/test/support*.e2e-spec.ts`; new spec | No real support log or accepted pilot burden | External access-controlled support log; recurring-category review; owner acceptance |
| Pilot report | Implemented, not integrated | `apps/api/src/analytics/pilot-metrics.ts` (`buildPilotMetricsReport`, `serializePilotMetricsReport`) | `apps/api/src/analytics/pilot-metrics.spec.ts` (empty period, zero denominators, synthetic exclusion, timezone boundaries, incomplete provider data) | No report artifact or accepted pilot evidence | Genuine pilot evidence; Product/Data review; owner acceptance |

## Reused components

- `apps/api/src/analytics/analytics-metrics.ts` — tenant-scoped spend and reconciliation logic.
- `apps/api/src/analytics/analytics-read-adapter.ts` — transactionally consistent read adapter and provider cost evidence.
- `apps/api/src/support/*` — support telemetry and access control.
- `apps/api/src/payments/*` — durable top-up and reconciliation foundations.
- `packages/domain/src/money.ts` — integer minor-unit money values.
- `packages/database/prisma/schema.prisma` — tenant-scoped call, usage, wallet, top-up and support substrate.

## Explicit non-claims

- No genuine pilot organization, campaign, call, top-up, spend or support evidence was found.
- Synthetic, development-test and production-test records are excluded from W7-02 primary metrics.
- No approved tariff exists, so cost per reached contact cannot be claimed as a production metric.
- No W7-02 acceptance has been signed. The workplan status remains `In Progress`.

# W7-02 Pilot Metrics Report Template

This template is produced by `buildPilotMetricsReport` in `apps/api/src/analytics/pilot-metrics.ts`. It is a capability and evidence container only. It does not sign W7-02 and does not claim §33 compliance because the authoritative specification text is unavailable locally.

## Required report contents

1. Reporting period (inclusive `from`, exclusive `to`, named timezone).
2. Participating organizations, classified as genuine pilot, synthetic, development test or production test.
3. Activation.
4. Time-to-value.
5. Top-up conversion.
6. Repeat use.
7. Spend.
8. Cost per reached contact.
9. Support burden.
10. Metric definitions.
11. Data sources.
12. Data completeness.
13. Known limitations.
14. Operational findings.
15. Recommendations.
16. Acceptance status, with no signature and no acceptance claim.

## Data rules

- Money is represented as integer UGX minor units. No floating-point money is used.
- Failed, abandoned, duplicated and reversed top-ups are excluded from conversion and spend.
- Retries are deduplicated per recipient within a campaign before calculating cost per reached contact.
- Zero reached contacts returns `null`, never zero, infinity or `NaN`.
- Synthetic, development-test and production-test records are counted in the classification section and excluded from every primary metric.
- Incomplete provider cost or provider outcome data is reported as unavailable rather than estimated.
- The report can be rendered as JSON or Markdown through `serializePilotMetricsReport`.

## Acceptance status

`AWAITING_PILOT_EVIDENCE` or `AWAITING_MANUAL_ACCEPTANCE`. The report never emits `ACCEPTED` and never contains a signature.

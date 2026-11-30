# W8-01 Pricing Configuration Readiness

## Existing implementation

- Pricing package: `packages/pricing/src/index.ts`.
- Campaign pricing service: `apps/api/src/campaigns/campaigns.service.ts`.
- Dispatch cost policy: `apps/worker/src/reliability/dispatch-cost-policy.ts`.
- Fail-closed execution wiring: `apps/worker/src/campaigns/campaign-execution.module.ts`.
- Tests: `apps/api/src/campaigns/campaign-pricing.spec.ts`.

## Current state

- Pricing is intentionally fail-closed.
- No production tariff is configured.
- No rates have been invented.
- Paid dispatch remains disabled.
- Cost per reached contact cannot be claimed without an approved tariff.

## Required for approval

- Product/Finance-approved tariff source.
- Signed MVP v5.1 §16 or successor pricing authority.
- Effective dates.
- Currency, category, minimum, increment and rounding rules.
- Wallet and spending-cap policy.
- Loading and validation through the existing narrow policy.
- Audit logging for pricing changes.
- Fail-closed behaviour when required pricing is missing or invalid.

## Prohibited in this gate

- Inventing production prices.
- Changing production tariffs.
- Modifying customer wallet balances.
- Activating billable operations for demonstration.

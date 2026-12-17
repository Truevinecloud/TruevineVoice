# ADR 0041: Voice usage charges retain the approved pricing snapshot

- **Status:** Accepted for implementation; production tariff approval withheld
- **Date:** 2026-12-17

## Context

Voice calls are charged after verified provider duration is received. The
customer charge must remain reproducible even if the currently approved tariff
changes later. A tariff can also contain a fixed per-attempt component, so a
rate-only formula is not sufficient evidence for a historical charge.

## Decision

At execution authorization, the approved tariff identity and integer pricing
components are copied to the immutable execution snapshot. At settlement, the
usage quote and immutable usage event retain:

```
customer_charge_minor =
  fixed_charge_minor + rate_per_second_minor * billed_seconds
```

Both usage tables enforce this formula in PostgreSQL. Existing rate-only
history is migrated additively with `fixed_charge_minor = 0`; no financial row
is edited or deleted. The wallet debit remains an append-only ledger entry
paired to exactly one usage event. A correction is a compensating reversal.

Provider-reported amount and currency remain evidence only and never determine
the customer charge.

## Consequences

- Historical charges can be audited without consulting mutable tariff rows.
- A fixed charge cannot disappear between rating and settlement.
- New settlement code requires the reviewed migration before activation.
- Missing or invalid pricing snapshots, provider duration, funding, or identity
  evidence fail closed into reconciliation rather than creating a debit.
- Customer and platform billing views expose the retained pricing version and
  exact integer charge, while provider field names stay at the adapter boundary.

Production tariff approval, provider activation, real usage, and live wallet
settlement remain separate owner-authorized gates.

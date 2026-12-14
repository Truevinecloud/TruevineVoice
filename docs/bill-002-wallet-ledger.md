# BILL-002 — Customer wallet and financial ledger

Status: implementation in progress; production billing remains disabled.

## Scope

BILL-002 reuses the existing append-only `wallet_entries` ledger. The wallet
balance remains a projection of committed ledger rows; no mutable balance column
or second financial source of truth is introduced.

- Customer wallet responses expose ledger, held reservation, and available
  minor-unit balances.
- Customer and platform transaction reads support scoped detail, cursor
  pagination, type filters, and inclusive date ranges.
- Ledger records expose a stable reference, derived type, and `COMPLETED`
  status. Pending top-up requests remain separate and never affect balances.
- Campaign dispatch reservations are read as `HELD` projections only. They do
  not create ledger entries.
- Payment wallet credit and payment-intent `SUCCEEDED` state are committed in
  one PostgreSQL transaction. Replays return the existing credit.
- Payment-intent status and provider-reference updates use the organization
  composite key, preventing cross-tenant updates.

## Integrity boundaries

Existing database triggers continue to reject wallet-entry update, delete, and
truncate operations. Existing composite organization keys, unique references,
payment-intent uniqueness, advisory-locked platform adjustments, and
compensating usage reversals remain authoritative.

MTN production activation, callback authentication, and provider-environment
hardening remain fail-closed dependencies outside this wallet projection scope.
No production payment, wallet mutation, or historical-record change is
performed by this assignment.

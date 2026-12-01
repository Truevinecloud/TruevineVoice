# Ledger reconciliation runbook

## Purpose

Reconcile voice usage spend with the append-only wallet ledger.

## Rules

- PostgreSQL is the system of record.
- Ledger entries are append-only; corrections use compensating entries.
- Do not edit or delete historical ledger entries.
- Do not derive charges from floating-point values.

## Procedure

1. Run the analytics reconciliation path over the affected organization and period.
2. Compare usage events, debits, reversals and credits.
3. Investigate any `LEDGER_MISMATCH`, duplicate, orphan or tenant mismatch error.
4. Apply a compensating entry only through reviewed application code.
5. Record the reconciliation result and evidence.

## Evidence to record

- Organization, period, usage event count, debit count, credit count, mismatch details and resolution.

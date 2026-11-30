# Provider outage runbook

## Purpose

Handle an Africa's Talking or other voice provider outage without creating unpriced or duplicate calls.

## Detection

- Provider health and callback processing metrics.
- Failed call initiation reconciliation.
- Campaign status divergence from provider callbacks.

## Response

1. Stop new dispatch if required using the documented emergency stop path.
2. Do not activate an unapproved provider configuration.
3. Preserve callback and attempt evidence for reconciliation.
4. Reconcile calls only through the existing idempotent reconciliation services.
5. Resume dispatch only after provider recovery and authorization.

## Evidence to record

- Outage window, affected campaigns, reconciliation result, and resumption authorization.

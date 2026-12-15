# BILL-003 payment integration

Status: implemented for disposable MTN sandbox verification; production
collection is blocked and no production payment or migration action is
authorized by this change.

## Implemented boundary

- Customer MTN top-up initiation is organization-scoped, permission- and
  CSRF-protected, and exposed through the web BFF allowlist.
- The request is persisted before provider traffic. The server-generated MTN
  `X-Reference-Id` is durable and reused on retries.
- Active provider-environment selection is authoritative. More than one active
  MTN environment, no active environment, missing credentials, or a failed
  credential decrypt fails closed.
- Callback bodies are never treated as payment proof. Verification performs a
  provider status lookup and compares provider reference, integer amount and
  currency.
- Provider event evidence, payment attempt, wallet entry, and `SUCCEEDED`
  status are committed in one PostgreSQL transaction. The wallet entry remains
  append-only and `(organization_id, payment_intent_id)` remains the
  exactly-once credit fence.
- Reconciliation is reconstructible from PostgreSQL, claims attempts under a
  transaction lock, uses bounded exponential backoff, and records exhaustion as
  `RECONCILIATION_REQUIRED`.
- Platform Billing Admin shows unresolved payment intents alongside negative
  wallet alerts.

## Production fail-closed gates

The MTN production Collection base URL and exact token URL, Uganda account and
currency contract, callback method/routing/authentication, approved source
constraints, and reconciliation source are not verified in the repository's
contract evidence. The production adapter therefore rejects `PRODUCTION`, and
the default callback authenticator rejects public ingress. No credentials,
provider activation, real payment, production reconciliation, service restart,
or migration deployment was performed.

Before production enablement, the payment owner must supply and approve:

1. the exact production Collection and token endpoints and target environment;
2. the merchant account/currency and onboarding details;
3. the callback method, routing binding and authentication/source controls;
4. the authoritative reconciliation artifact and discrepancy procedure; and
5. a separate owner authorization for activation after hosted tests pass.

Airtel remains deferred. Do not infer its contract from MTN or from the
repository's configuration field names.

## Verification

Focused unit and HTTP tests use provider fakes and never call MTN. The
PostgreSQL settlement test is in
`apps/api/test/payment-intents.e2e-spec.ts`; it requires the existing
disposable-database guard and proves concurrent replay produces one wallet
entry. Run it only with the existing disposable test environment.

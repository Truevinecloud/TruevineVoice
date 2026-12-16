# ADR 0038: MTN sandbox acceptance boundary

- **Status:** Proposed; owner approval required before any deployment decision
- **Date:** 2026-12-16
- **Related:** [ADR 0037](0037-isolated-native-mtn-sandbox.md)

## Context

PRs #313, #315 and #317 were reviewed against the current payment code and
database model. The live application already has the MTN sandbox credentials in
the platform-owned encrypted configuration row and has the reviewed MTN
sandbox client, callback route, verification lookup, atomic settlement and
reconciliation worker. The current readiness failure is the deliberate
`MTN_SANDBOX_ORGANIZATION_ID` deployment binding added by PR #313, not a missing
credential or a need to copy the credential row.

The owner requested an architecture review before provisioning the additional
native-VPS environment described by ADR 0037.

## Evidence

### Financial ledger integrity

- `PaymentIntent`, `PaymentAttempt`, `PaymentProviderEvent`, `WalletEntry` and
  `TopUpRequest` all carry `organization_id`.
- Composite foreign keys and unique constraints bind payment evidence and
  wallet credits to the same organization.
- `PrismaPaymentIntentStore.settleVerified` commits provider evidence, the
  payment status and the append-only wallet entry in one transaction.
- `(organization_id, payment_intent_id)` is the exactly-once wallet-credit
  fence; balances are projections of immutable entries.

### Tenant and provider isolation

- The authenticated organization context supplies the tenant id; the top-up
  body cannot choose it.
- In a production process, initiation, callback authentication, callback
  verification and reconciliation all require the designated sandbox
  organization for `MTN_MOMO / SANDBOX`.
- `MtnMomoClient` supports `SANDBOX` only. Production transport and production
  activation remain fail-closed.
- The callback body is only a prompt. The processor performs an independent MTN
  status lookup and verifies reference, amount and currency before settlement.

### Existing operational surfaces

- Super Admin payment settings already owns encrypted provider configuration,
  callback configuration, activation, and MTN connection testing.
- Billing Admin already exposes organization wallets, payment intent history,
  reconciliation alerts and audit history, including provider/environment
  fields.
- A read-only sandbox assignment summary can link to those existing surfaces;
  a second credential or financial-management interface is unnecessary.

## Decision proposal

Do not provision ADR 0037's separate application, database, Redis instance or
worker for the current acceptance run. Use the existing production application
with:

1. one owner-created disposable organization;
2. `MTN_SANDBOX_ORGANIZATION_ID` set through the protected deployment
   environment;
3. the already-configured encrypted MTN sandbox credentials;
4. the existing public callback route; and
5. the existing Billing Admin wallet-adjustment, history and reconciliation
   controls.

This proposal does **not** weaken any execution or activation guard and does not
authorize a wallet entry or an MTN transaction. It requires separate owner
approval for the organization/wallet mutation and for external sandbox
acceptance.

ADR 0037 remains a valid fallback if the owner requires physical database,
worker or callback-host separation rather than the application's enforced
tenant/provider boundary. That fallback has materially higher operational cost:
separate DNS/TLS, PostgreSQL database and role, Redis service, PM2 processes,
Nginx hosts, secret materialization, release management and a second entry of
the existing MTN credentials.

## Consequences

### Positive

- No paid infrastructure or additional services.
- No duplicate MTN credential storage or configuration workflow.
- No production database, wallet or provider activation is changed merely to
  make the sandbox page ready.
- Existing ledger, idempotency, callback verification and worker safeguards are
  exercised in the same code path that will run acceptance.

### Boundary

The sandbox records live in the existing PostgreSQL database but are strictly
organization-scoped and labelled with `provider=MTN_MOMO` and
`environment=SANDBOX`. This is logical financial isolation, not a physical
database boundary. If policy requires physical separation of sandbox records,
ADR 0037 must be owner-approved and provisioned instead.

## Owner gate

Before acceptance, the owner must approve the proposed boundary, provide the
disposable organization UUID through the protected runtime configuration, and
separately approve the synthetic wallet credit and each MTN sandbox scenario.
No credentials are printed or copied by this decision.

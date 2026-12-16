# MTN Uganda production Collections owner guide

Status: blocked pending provider contract evidence and separate production
activation authorization.

This guide is an owner handoff, not an activation procedure. Do not enter
production secrets, activate an environment, submit a payment, or change
wallet data until every prerequisite below is evidenced and approved.

## Current state

- MTN sandbox transport is supported for disposable verification.
- MTN Uganda production transport is intentionally unavailable and fail-closed.
- Airtel Money is configuration-only and is outside BILL-003.
- The saved sandbox callback value
  `https://sandbox.momodeveloper.mtn.com/v1_0/apiuser` is invalid for this
  application: it is an MTN provisioning endpoint, not a callback URL.
- The application callback route is
  `https://voice.truevinecloud.online/api/payments/mtn/callback`, subject to
  final operations confirmation of the public API hostname. It must not be
  entered until the callback authentication/source-control contract is
  implemented and deployed.

## MTN evidence the owner must obtain

Obtain the following from MTN's Account/Partner Portal or written Collections
onboarding contract. Do not infer a production value from the sandbox hostname.

1. Collections product entitlement for the Truevine merchant account.
2. Production API base URL and fully qualified token URL.
3. Production `X-Target-Environment` value, expected to be `mtnuganda` from
   the public Uganda error documentation, and confirmation that the account is
   enabled for UGX.
4. Production Collections subscription key.
5. Production API user and API key, provisioned separately from sandbox.
6. Whether this account is an aggregator and, if so, the contracted
   `transferType` value.
7. Collection callback method (`PUT`, `POST`, or both) and confirmation that
   `X-Callback-Url` is the production request header.
8. Callback-host registration procedure and the approved callback source IP
   ranges, signature/header, shared secret, or other authentication mechanism.
   The public pages reviewed for BILL-003 did not establish a cryptographic
   signature contract.
9. The authoritative reconciliation/settlement report or API, reporting
   cadence, dispute process, and status-polling limits.
10. Commercial terms: transaction fees, payer/merchant charge treatment,
    settlement timing and account, taxes, limits, currencies, refunds or
    reversals, support contacts, and SLA.

Retain the contract or portal export in the approved owner evidence store.
Never paste credentials, tokens, callback secrets, or connection strings into
issues, chat, screenshots, or repository files.

Official references:

- [MTN API User and API Key Management](https://momodeveloper.mtn.com/api-documentation/api-description)
- [MTN Use Cases](https://momodeveloper.mtn.com/api-documentation/use-cases)
- [MTN Callback](https://momodeveloper.mtn.com/api-documentation/callback)
- [MTN Common Error Codes](https://momodeveloper.mtn.com/api-documentation/common-error)
- [MTN interactive Collection reference](https://momodeveloper.mtn.com/API-collections)
- [MTN Best Practices](https://momodeveloper.mtn.com/best-practices)

## Truevine configuration entry

After the production adapter and callback controls are independently reviewed
and deployed, a Platform Owner may use **Admin → Settings → Payment
integrations**:

| Field | Production value |
| --- | --- |
| Provider | `MTN Mobile Money` |
| Environment | `Production` |
| Subscription key | MTN-issued Collections subscription key |
| API user | MTN-issued production API user |
| API key | MTN-issued production API key |
| Callback URL | `https://voice.truevinecloud.online/api/payments/mtn/callback`, only after the final hostname and callback contract are approved |

Save each environment separately. Sandbox and production credentials are not
interchangeable. Saving does not activate an environment. The callback URL
must be HTTPS, use a public hostname, contain no credentials/query/fragment,
and be the application endpoint rather than any MTN API or provisioning URL.

The current saved sandbox value must be replaced by the approved application
callback URL through the normal Admin configuration flow; this guide does not
authorize that change.

## Readiness and activation gates

Production must remain unavailable until all gates are green:

- MTN contract evidence above is attached and reviewed.
- Production transport has the verified base/token URLs and target environment.
- Callback method/header/authentication/source controls are implemented and
  covered by tests.
- Status polling and owner-confirmed reconciliation are operational.
- Credentials are entered through Admin and the read-only connection test
  succeeds without exposing secrets.
- Hosted CI, deployment, health, and read-only browser checks pass.
- The owner confirms the financial baseline and a separate Platform Owner
  explicitly authorizes activation.

Activation is a distinct, auditable action. Do not use a sandbox success,
HTTP 202, callback body, or connection test as proof that a real collection
settled. No real payment is part of this handoff.

## Commercial sign-off

Before activation, record the agreed fee and settlement model, including who
absorbs provider fees, whether fees are included in or added to the requested
amount, UGX limits, settlement timing, chargebacks/reversals, reconciliation
ownership, escalation contacts, and support/SLA coverage. The application
ledger remains append-only; corrections require compensating entries rather
than edits.

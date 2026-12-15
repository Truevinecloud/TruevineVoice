# BILL-002 — Customer wallet and financial ledger

Status: **Completed** for the BILL-002 wallet, ledger, billing-history, wallet
adjustment, tariff-management UX, authorization, audit, and deployment-acceptance
scope. Production payment collection, MTN activation, outbound calling, and
production tariff creation/approval remain disabled and outside this closure.

Closure date: 2026-12-15
Release: `28415d9ddd090f3642e09b73a57d8a17d7cce512`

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
No production payment, wallet mutation, tariff mutation, or historical-record
change was performed for this closure.

## Final acceptance evidence

### Hosted application and responsive evidence

- Exact-main CI run `49522965061` passed lint/typecheck/Prisma validation,
  unit tests, E2E tests, production build, and the billing browser job.
- Hosted billing checks passed customer and Admin layouts at
  320, 375, 390, 430, 768, 1024, 1280, 1440, and 1920px, including the
  required 320, 390, 768, 1024, 1440, and 1920px widths.
- Audio, authentication, and role-switch browser runs also passed:
  `49522965191`, `49522965426`, and `49522965074`.
- The hosted billing artifact contains 36 billing screenshots and the related
  hosted audio/campaign artifact contains 5 screenshots: 41 total. The
  adjustment form, confirmation modal, tariff form, and customer transaction
  history captures were reviewed for the previously reported clipping,
  labeling, overflow, and responsive-layout defects.
- Hosted fixtures are disposable synthetic data. Their deliberate fixture
  writes exercised retry/idempotency behavior and did not touch production.

Evidence:

- [Billing screenshots](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49522965061/artifacts/16869389124)
- [Audio browser screenshots](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49522965191/artifacts/16870002738)

### Production release and service evidence

Protected deployment run `49524173711` completed successfully for the exact
SHA. The deployment recorded:

- Active release:
  `/var/www/TruevineVoice/releases/28415d9ddd090f3642e09b73a57d8a17d7cce512-1797333856614`
- `current`, `REVISION`, and `READY` all resolve to the expected SHA.
- `truevine-web`, `truevine-admin`, `truevine-api`, and `truevine-worker`
  were online with zero restarts; each PM2 working directory was inside its
  corresponding application directory in the active release.
- PostgreSQL 18 is the native `main` cluster on port 5432, database
  `truevine_voice`.
- Redis, API health, customer portal, and Super Admin portal were healthy.
- Production API health returned HTTP 200 with PostgreSQL and Redis `up`.

### Production migration evidence

The owner-authorized read-only inspection confirmed:

- Prisma reported `Database schema is up to date!`.
- 46 repository migrations and 46 successfully applied migrations.
- Unfinished migrations: 0.
- Rolled-back migrations: 0.
- No failed, pending, or divergent migrations.
- The migration ledger was inspected inside an explicitly read-only PostgreSQL
  transaction.

### Production ledger and audit evidence

For organization
`9921d679-9394-4aae-9b24-9a518803edfb`, the owner-authorized read-only query
confirmed:

- Currency: UGX.
- Confirmed ledger entries: 2.
- Recomputed confirmed ledger balance: `UGX 8,000`.
- Successful `platform.billing.wallet_adjusted` audit events: 2.
- Duplicate transaction references: 0.
- `wallet_entries_append_only` trigger: enabled.
- `wallet_entries_no_truncate` trigger: enabled.

Previously observed customer and Super Admin production balances matched
`UGX 8,000`. Earlier UI acceptance also observed pending top-ups of
`UGX 60,900` and reserved funds of `UGX 0`; those two values are UI evidence,
not results of the latest SQL query.

No tariff audit events were returned by the production action filter. This
closure does **not** claim that a production tariff was created or approved.
Tariff form and overlap behavior were verified through hosted disposable
fixtures and repository tests only.

## Control review

| Control | Evidence and result |
| --- | --- |
| Immutable ledger | Production append-only and no-truncate triggers enabled. Disposable PostgreSQL E2E rejects update, delete, invalid currency, missing tenant, and duplicate reference writes. |
| Atomicity | `PrismaBillingAdminStore.adjustWallet()` uses one transaction for locks, balance read, ledger insert, and security/identity audit evidence. E2E coverage verifies before/change/after evidence commits with the entry. |
| Durable idempotency | Organization/reference uniqueness and transaction-scoped advisory locking are enforced. Replay returns the original entry without a second success audit; conflicting reuse is rejected. |
| Concurrency | Idempotency lock and organization/currency balance lock are acquired in a consistent order. E2E coverage verifies concurrent same-key requests create one entry and concurrent cross-organization reuse permits only one commit. |
| Organization isolation | Composite tenant keys and guards remain in force. Disposable E2E coverage rejects foreign wallet access and foreign transaction cursors. |
| Financial permissions | HTTP coverage allows `BILLING_ADMIN` and `PLATFORM_OWNER`, rejects unrelated platform roles, and requires a valid session and CSRF token. |
| Money representation | Amounts remain integer minor units with explicit currency; no floating-point charge calculation was added. |

The implementation and test evidence reviewed above is in
`apps/api/src/billing-admin/prisma-billing-admin.store.ts`,
`apps/api/src/billing-admin/billing-admin.service.ts`,
`apps/api/test/billing-admin.http.spec.ts`,
`apps/api/test/billing-admin.e2e-spec.ts`,
`apps/api/test/billing.e2e-spec.ts`, and the wallet migration that installs the
database triggers.

## Rollback compatibility and release retention

The owner recorded 11 READY release directories, including the active release.
The previous distinct candidate is:

`54620c6279a96209f95abd9422df5b215d3ca940-1797324653765`

Repository inspection confirms that rollback:

- Selects only READY directories whose name begins with the requested SHA.
- Requires exactly one matching READY directory.
- Switches only the four managed PM2 processes and re-runs health verification.
- Skips migrations during code rollback.
- Does not reverse SQL; database restoration requires separate authorization.

Duplicate READY directories therefore create a real rollback-selection
ambiguity: the rollback command refuses to choose when more than one READY
directory matches a SHA. This is tracked as infrastructure follow-up; no release
was deleted and no rollback was executed. Before any rollback, the selected
previous release must also remain compatible with the already-applied
production schema, because code rollback does not roll back migrations.

## Technical follow-ups

| Item | Severity | Production impact | Follow-up |
| --- | --- | --- | --- |
| npm audit: 13 vulnerabilities, including 3 high and 1 critical | High/critical dependency risk | No deployment or health failure observed; unresolved dependency exposure remains | Separate reviewed dependency remediation; do not run `npm audit fix` against production. |
| Prisma `SetNull` action on a required relation | Medium schema correctness risk | Build and runtime health passed; the affected referential path could behave incorrectly if exercised | Review relation optionality or referential action in a separate schema task. |
| GitHub Actions Node.js 20 deprecation warning from artifact upload | Low operational maintenance | Hosted artifact uploads succeeded; no production runtime effect | Update the action/runtime policy in a coordinated CI maintenance change. |
| Duplicate READY release directories | Medium rollback-operability risk | A rollback request for an ambiguous SHA is correctly refused; active production is unaffected | Add audited retention and duplicate-resolution procedure before pruning or selecting releases. |

## Replacement workplan row

The authoritative `Truevine_Voice_MVP_Workplan_v4.csv` is not present in this
checkout. Using its historical 12-column schema, the owner can replace the
missing BILL-002 row with this exact CSV row:

```csv
BILL-002,5,Billing,Customer wallet and financial ledger,"Append-only wallet projection, scoped transaction history, audited platform adjustments, and tariff-management UX.",Backend/Security,BILL-001,P0,Completed,"Hosted exact-main UI and responsive evidence; protected production SHA and health; owner-authorized read-only migration, ledger, trigger, audit, and PM2 evidence; production tariff approval intentionally not exercised.",Live,"ADR 0012; ADR 0025"
```

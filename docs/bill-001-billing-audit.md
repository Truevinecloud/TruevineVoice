# BILL-001 — Billing architecture audit

| Field            | Value                                                                 |
| ---------------- | --------------------------------------------------------------------- |
| Task             | BILL-001 — billing audit and readiness assessment                      |
| Type             | Evidence-based audit. No financial behaviour was changed.              |
| Audited revision | `4003d93e80563b40794d6674b2c256a825a14bbe` (current checkout)             |
| Prior baseline   | `8ca7ac673431d5eafbea3338e56d22015af83a14` (`origin/main`, PR #269)       |
| Evidence cut-off | 2026-12-14 (UTC)                                                         |
| Production build | `36c4b27b763afba872c342fb5412402ac1ddd60c` (read-only browser/health)     |
| Status           | Revalidated. Billing is **not ready** for production enablement.          |

This document is a read-only assessment of the billing architecture already in
the repository. It does not redesign billing, add financial functionality,
alter the Prisma schema or migrations, change balances, initiate payments or
campaigns, modify production configuration or records, or begin BILL-002.

## Revalidation addendum — 2026-12-14

The PR #269 findings were rechecked against the current checkout and remain
applicable unless explicitly noted below. No source, schema, migration,
configuration, production record or financial state was changed during this
revalidation.

### Current classification

| Area | Classification | Current evidence |
| --- | --- | --- |
| Ledger immutability, integer money and compensating-entry model | **PASS** | Current schema/migrations and hosted verification remain consistent with ADRs 0012 and 0025. |
| Tenant isolation and RBAC design | **PARTIAL** | Customer and platform routes are permission-guarded, but the payment-intent store still updates by ID before checking organization scope (BILL-G-05). |
| Payment environment and activation | **FAIL — P0** | Initiation, callback and reconciliation still resolve `MTN_MOMO/SANDBOX`; initiation still does not require `active` (BILL-G-01). |
| Payment settlement and callback state machine | **FAIL — P0** | Wallet credit/status writes remain separable, and verified provider-event rows remain overwrite-based; provisional states can suppress later success (BILL-G-02/G-03). |
| Customer payment journey | **FAIL — P1** | The browser payment client paths remain absent from the web BFF allowlist (BILL-G-06). |
| Tariff administration and billing UI | **PARTIAL** | Read/write surfaces, integer formatting, confirmation affordances and role-aware views exist; tariff database invariants and full payment execution remain incomplete. |
| Tailwind implementation | **PARTIAL** | Tailwind v4/PostCSS is configured in both apps and utilities are used on selected web billing layouts, but most billing/admin presentation remains handwritten CSS and semantic classes rather than a consistently mobile-first utility architecture. |
| Production admin authentication | **NOT VERIFIED / P1 follow-up** | Read-only production inspection rendered operational data but logged 401 responses for `/admin/api/me` and `/admin/api/platform/operations/me`. This requires an approved session/proxy investigation; no conclusion of data exposure is drawn from this observation. |

### UI, responsive and production evidence

- Required viewport review targets were treated as 320, 375, 390, 768, 1024,
  1440 and 1920px. The repository uses wrapping controls, fixed-layout
  tables, `min-width: 0`, container queries and responsive web grid utilities;
  however, there is no complete automated billing visual matrix across all
  target widths. Responsive readiness is therefore **PARTIAL**, not PASS.
- The dark canvas, gold accent, existing typography and navigation conventions
  remain present. This revalidation does not authorize a visual rebuild.
- Production read-only smoke checks rendered the admin status surface and the
  client contacts surface; API/PostgreSQL/Redis were reported healthy and the
  voice provider reported `CONFIGURED_NOT_READY`. A client contact search
  returned one matching synthetic record and was cleared. No billing write,
  payment, wallet mutation or provider action was attempted.
- Hosted CI reruns passed production build, unit, E2E/security, billing-browser,
  auth-UI and role-switch browser checks. The audio browser job timed out while
  installing its pinned browser dependency before scenarios ran; this is an
  infrastructure/setup failure, not an application assertion.

### Revalidated disposition

The release disposition is unchanged: **BLOCKED for production billing
enablement**. The P0 findings BILL-G-01, BILL-G-02 and BILL-G-03 remain release
blockers, with BILL-G-04 through BILL-G-08 required hardening before any
collection enablement. Production provider rows, migration state and payment
activation state remain unverified and must not be inferred from the healthy
health endpoint.

## Tailwind CSS and billing UI acceptance audit — 2026-12-14

This closes the outstanding frontend acceptance review. It is documentation and
backlog only; it does not authorize BILL-002 or any application change.

### Tailwind verification matrix

| Check | Classification | Exact evidence |
| --- | --- | --- |
| Installed version | **PASS** | Tailwind CSS `4.3.5` and `@tailwindcss/postcss` `4.3.5` in `apps/admin/package.json`, `apps/web/package.json`, and `package-lock.json`. |
| PostCSS | **PASS** | `apps/admin/postcss.config.mjs` and `apps/web/postcss.config.mjs` load `@tailwindcss/postcss`. |
| Global stylesheets | **PASS** | `apps/admin/src/app/globals.css:1` and `apps/web/src/app/globals.css:1` import `tailwindcss`; web CSS-first `@theme` is at `apps/web/src/app/globals.css:10-22`. |
| Admin billing utilities | **PARTIAL** | `apps/admin/src/app/billing/page.tsx` and `billing-ui.tsx` use semantic classes (`card`, `health-grid`, `button-row`, `technical-nav`); responsive layout is primarily handwritten CSS. |
| Admin tariffs utilities | **PARTIAL** | `apps/admin/src/app/organizations/[organizationId]/tariffs/page.tsx` uses `.platform-admin-table` and `.search-bar`, not Tailwind responsive utilities for its header/form. |
| Customer billing utilities | **PARTIAL** | `apps/web/src/app/app/billing/BillingView.tsx:127,133` uses `grid`, `gap-4`, `lg:grid-cols-2`; forms and billing CSS remain predominantly handwritten. |
| Shared components/tokens | **PARTIAL** | Admin `modal-dialog.tsx`; web `AppUI.tsx` (`SectionCard`, `EmptyState`, `StatusBadge`); token files are `apps/admin/src/app/design-system/tokens.css` and `apps/web/src/app/app/design-system/tokens.css`. Web imports tokens from `apps/web/src/app/layout.tsx:6`; admin root layout imports only `globals.css` and `platform-shell.css`, so admin tokens are not globally wired for billing. No shared billing table/form primitives exist. |
| Legacy CSS/inline styling | **PARTIAL** | `apps/admin/src/app/billing/billing.css`, `apps/web/src/app/app/billing/billing.css`, and broad global rules in both `globals.css` files remain the primary billing styling. No reviewed billing JSX uses inline `style`. |
| Production inclusion | **PASS for inclusion; NOT VERIFIED for source coverage** | Hosted production builds passed and deployed billing pages visibly render compiled styles. No `.next` artifact is committed for generated-CSS inspection. |

### Billing page classification

| Page | Classification | Evidence |
| --- | --- | --- |
| Billing Overview | **PARTIALLY IMPLEMENTED** | `apps/admin/src/app/billing/page.tsx`, `billing-ui.tsx`; functional cards exist but are semantic-CSS based. |
| Wallet management | **PARTIALLY IMPLEMENTED** | `billing/page.tsx`, `billing-ui.tsx`, `billing.css`; tables/mobile records exist without a complete width matrix. |
| Voice Tariffs | **PARTIALLY IMPLEMENTED** | `apps/admin/src/app/organizations/[organizationId]/tariffs/page.tsx`; CRUD exists, mobile header/identifier/form need redesign. |
| Payments | **PARTIALLY IMPLEMENTED** | Billing payments tab renders; collection is unavailable and customer payment execution remains incomplete. |
| Reconciliation | **PARTIALLY IMPLEMENTED** | Reconciliation panel renders alerts/unavailable messaging; provider settlement workflow is incomplete. |
| Financial Audit | **PARTIALLY IMPLEMENTED** | Audit history renders; long actor/reference values and mobile record density need a shared record pattern. |
| Customer billing and wallet | **PARTIALLY IMPLEMENTED** | `apps/web/src/app/app/billing/page.tsx`, `BillingView.tsx`, `BillingForms.tsx`, and `billing.css`; reads/profile/pending requests work, but payment routes are not BFF-allowlisted. |

### Desktop/mobile UI assessment and six findings

The supplied desktop and mobile captures, production read-only inspection and
source review were assessed against the requested widths 320, 375, 390, 768,
1024, 1440 and 1920px. The supplied captures demonstrate representative
desktop/mobile states; they do not constitute automated evidence at every
listed width. Dark/gold branding is preserved. The six outstanding UI findings
are:

| ID | Priority | Finding and exact evidence | Recommendation |
| --- | --- | --- | --- |
| BILL-UI-001 | P1 | Voice Tariffs mobile header actions compete with the wrapped title; `page.tsx:263-276`, supplied mobile captures. | Shared responsive header: stacked title/context/actions on mobile, aligned actions at breakpoints. |
| BILL-UI-002 | P1 | Full organization UUID dominates and wraps through the mobile card; `page.tsx:300-305`, supplied captures. | Use organization name primarily; expose shortened UUID with accessible full-value disclosure/copy. |
| BILL-UI-003 | P1 | Create/edit is an inline `.search-bar` form; `page.tsx:393-489`, `globals.css:137-139`; mobile becomes a long scroll. | Use accessible `ModalDialog`, one field per row, consistent widths, focus return/Escape and mobile scrolling. |
| BILL-UI-004 | P1 | Responsive table behavior differs: global table scroll/card rules exist at `admin/globals.css:65-68,239-257`, but tariff rows have no labelled mobile-record transformation (`page.tsx:316-389`). | Reusable desktop-table/mobile-record component with safe wrapping and no page overflow. |
| BILL-UI-005 | P2 | Tariff loading/error/empty states are plain (`page.tsx:278-297`) while billing has richer section states. | Shared accessible `LoadingState`, `EmptyState`, `ErrorState` and retry patterns. |
| BILL-UI-006 | P1 | Customer payment client calls are not in `apps/web/src/app/api/[...path]/allowlist.ts:36-41`; collection cannot complete through the BFF. | Keep fail-closed; after backend fixes add allowlist and browser journey coverage. |

Required remediation standards: preserve dark/gold branding and typography; use
Tailwind responsive utilities; one field per row; accessible create/edit dialogs;
consistent input widths; responsive tables/mobile records; reusable loading,
empty and error states; and automated checks for keyboard access, dialog
semantics and `scrollWidth === clientWidth`.

### Prioritized frontend backlog

| Assignment | Priority | Acceptance criteria |
| --- | --- | --- |
| BILL-FE-001 — Tariff header/identifier | P1 | At 320/375/390px no overlap or clipping; organization name is primary and UUID is accessible without dominating; desktop alignment passes at 1024/1440/1920px. |
| BILL-FE-002 — Tariff dialog | P1 | `role=dialog`, accessible name, focus trap/return, Escape cancel, one field per row, validation preserved, no overflow at all targets. |
| BILL-FE-003 — Responsive records | P1 | Desktop headings remain; mobile records expose labels/actions and wrap long IDs safely for wallets/payments/audit/tariffs. |
| BILL-FE-004 — State components/Tailwind migration | P2 | Every page has tested loading/empty/error/retry states and documented Tailwind layout utilities without token regression. |
| BILL-FE-005 — Customer billing journey | P1 | Explicit unavailable/read-only state now; after backend enablement, pending/success/failure/retry browser flows pass at all widths. |
| BILL-FE-006 — Visual/accessibility matrix | P1 | Hosted browser assertions and screenshots cover all seven widths, keyboard behavior and zero unintended horizontal overflow. |

### Backend backlog

`BILL-002` (P0) unify provider environment/activation; `BILL-003` (P0) make
credit/status/evidence atomic; `BILL-004` (P0) correct callback state and
idempotency; `BILL-005` (P1) authenticate callbacks and scope updates;
`BILL-006` (P1) restore/test BFF payment routes and replay comparison; and
`BILL-007` (P1) make reconciliation single-owner, concurrency-safe and
alertable. BILL-008–011 remain the P2/P3 schema, lifecycle, reporting and
documentation backlog from the existing report.

### Authentication follow-up

Production inspection rendered the admin shell/operational data but logged
`401 Unauthorized` for `/admin/api/me` and
`/admin/api/platform/operations/me`. Expected behavior is that the admin BFF
forwards `tv_session`, API `SessionGuard` validates it, and platform permission
resolution returns the current role; a 401 should produce controlled
sign-in/session-expired handling, not a partially authenticated console.

Authorized coverage exists in
`apps/api/test/authorization.guard.spec.ts`,
`apps/api/test/w6-05-platform-admin.http.spec.ts`,
`apps/api/test/technical.http.spec.ts`,
`apps/api/test/payment-providers.http.spec.ts`,
`apps/api/test/billing-admin.http.spec.ts`,
`apps/admin/src/app/PlatformShell.session.spec.tsx`, and
`apps/admin/src/app/operations-dashboard.session.spec.tsx`. These cover valid,
unknown, expired and revoked sessions, role checks and protected routes, but do
not reproduce the exact deployed mixed-401 sequence. Impact is **NOT VERIFIED**:
the anomaly may cause stale permissions, missing navigation or misleading
partial data. Investigate cookie attributes, proxy forwarding, API lookup and
response handling with authorized fixtures only; do not weaken controls.

### Acceptance gates and limitations

Every subsequent billing assignment requires scoped owner approval, matching
unit/HTTP/database/browser tests, hosted lint/typecheck/Prisma/unit/E2E/build
success, and read-only production verification. Frontend assignments additionally
require the seven-width matrix, keyboard/accessibility checks, all state
variants and no unintended overflow. Backend assignments additionally require
tenant/RBAC, immutable-ledger/idempotency and migration-review evidence.

Limitations: generated `.next` CSS is not committed; production inclusion is
therefore evidenced by hosted builds and rendered styles. No complete billing
visual regression suite covers all seven widths. The mixed-401 sequence has not
been reproduced in an authorized automated environment. Payment configuration,
migrations and live reconciliation remain unverified and fail-closed.

## Method and limits

- Static review of the audited revision: Prisma schema and migrations, billing
  and payment API modules, worker settlement, pricing, web and admin surfaces,
  permission registry, tests, CI workflows, ADRs and runbooks.
- Hosted CI results for the audited revision and current deployment reruns were
  used; no local automated application tests were run for this audit.
- Production inspection was read-only: health checks and browser rendering of
  admin/client surfaces only. No database, provider API, payment, callback or
  wallet write was performed. Production provider-configuration rows,
  migration state and payment activation state are therefore **unverified**.
- The current production deployment observed during revalidation was
  `36c4b27b763afba872c342fb5412402ac1ddd60c`. The source paths containing the
  payment and billing findings remain unchanged in the current checkout.
  **The findings below describe deployed capability where confirmed, and
  repository capability where production state is explicitly unverified.**

---

## A. Executive summary

The repository contains a substantial and unusually careful billing foundation:

- An append-only `wallet_entries` ledger, enforced by database triggers and
  `CHECK` constraints, with balance derived as a projection.
- A customer wallet/billing read surface, billing-profile update, and pending
  top-up requests, all organization-scoped and permission-guarded.
- Platform billing administration with advisory-locked, append-only wallet
  adjustments and atomic audit evidence.
- AES-256-GCM encrypted payment-provider credentials with field-presence-only
  reads, one active environment per provider, and an audited activation flow.
- Integer minor-unit money throughout, UGX-only database constraints, and no
  floating-point arithmetic in the reviewed financial paths.
- A strongly transactional voice-usage settlement path with immutable quotes,
  append-only debits, compensating reversals, dispatch reservations and durable
  reconciliation rows.
- MTN MoMo request-to-pay, callback verification against the provider, and a
  reconciliation worker — all implemented, but pinned to the MTN sandbox.

It is not, however, ready to collect money in production. Three defects are
release-blocking:

1. **Environment and activation are not enforced end-to-end.** Collection
   readiness requires a **PRODUCTION** MTN configuration, while initiation,
   callback verification, the provider client and the reconciliation worker
   hardcode **SANDBOX**. Initiation also ignores the configuration's `active`
   flag. In the current production code a sandbox credential row could drive a
   payment even when the UI says production is not ready, and a production
   configuration could never be used by the payment path at all.
2. **Wallet credit and intent settlement are not atomic.** The wallet entry and
   the `SUCCEEDED` transition are two independent statements with no
   transaction. A failure between them leaves a paid intent in a non-success
   state, and a retry hits the unique constraint instead of recovering.
3. **Callback idempotency is keyed to a mutable transaction reference and
   treats non-terminal provider states as resolved.** The first callback for an
   `externalId` is recorded as `verified` even when the provider status is
   `PENDING` or `FAILED`, and later callbacks are short-circuited. A later
   `SUCCESSFUL` status can therefore be ignored; a `FAILED` intent is also
   excluded from the reconciliation scan.

A fourth, customer-visible defect makes the implemented MTN top-up UI
unreachable: the web BFF allowlist does not include
`/organizations/:id/payments/*`, although the browser client calls those paths.

**Recommended status: BLOCKED for billing enablement.** The ledger and usage
settlement foundations can be accepted. Payment collection must not be enabled
until BILL-G-01, BILL-G-02 and BILL-G-03 are fixed and verified. BILL-G-04 to
BILL-G-08 should be fixed in the same hardening sequence.

At the time of the audit read, production reported a healthy API and healthy
PostgreSQL/Redis, but billing is effectively disabled only because readiness
fails closed and (unverified) because no production provider is configured.
That is an operational accident, not a control: the payment endpoints are
registered and the reconciliation worker runs on every API instance.

---

## B. Existing architecture

### B.1 Component view

```mermaid
flowchart LR
  subgraph Browser
    WEB[apps/web<br/>/app/billing]
    ADMIN[apps/admin<br/>/billing + /settings/payments]
  end

  subgraph API[apps/api]
    BILL[BillingModule<br/>customer wallet, profile, top-ups]
    BADMIN[BillingAdminModule<br/>platform read + adjustments]
    PROV[PaymentProvidersModule<br/>credentials, activation, readiness]
    INTENT[PaymentIntentsModule<br/>intents, MTN initiation, callback]
    CB[MtnCallbackController<br/>POST /payments/mtn/callback]
    RECON[MtnReconciliationWorker<br/>every 30s]
    TARIFF[PricingModule<br/>tariffs + pricing resolver]
  end

  subgraph Data
    PG[(PostgreSQL<br/>system of record)]
    REDIS[(Redis / BullMQ<br/>queue only)]
  end

  MTN[MTN MoMo Collections API<br/>sandbox base URL]
  AT[Africa's Talking<br/>voice callbacks]

  WEB -->|BFF proxy /api| BILL
  WEB -->|BFF proxy /api| INTENT
  ADMIN -->|platform API| BADMIN
  ADMIN -->|PLATFORM_OWNER| PROV
  BILL --> PG
  BADMIN --> PG
  PROV --> PG
  INTENT --> PG
  INTENT --> MTN
  MTN -->|callback| CB
  CB --> PG
  CB --> MTN
  RECON --> PG
  RECON --> MTN
  AT -->|callback| API
  API --> PG
  API --> REDIS
```

### B.2 Top-up path (current)

```mermaid
sequenceDiagram
  participant U as Billing member
  participant W as apps/web
  participant P as BFF proxy
  participant A as API
  participant DB as PostgreSQL
  participant M as MTN sandbox

  U->>W: submit amount + phone
  W->>P: POST /organizations/:id/payments/mtn/top-up
  Note over P: route absent from allowlist<br/>request rejected here
  P-xA: (never reaches API today)
  A->>DB: create PaymentIntent PENDING
  A->>M: OAuth token (sandbox host)
  A->>M: Request to Pay (sandbox header)
  A->>DB: provider reference + INITIATED
  M-->>A: POST /payments/mtn/callback
  A->>M: GET transaction status (sandbox host)
  A->>DB: provider event + wallet entry + SUCCEEDED
```

The upper half is the browser journey today: it stops at the BFF proxy. The
lower half is the API route as implemented; it is reachable by a direct
authenticated client and would run if the allowlist entry existed.

### B.3 Usage settlement path

```mermaid
sequenceDiagram
  participant AT as Africa's Talking
  participant API as API callback controller
  participant R as CallbackReceipts
  participant S as UsageSettlement
  participant DB as PostgreSQL

  AT->>API: signed callback (AT_CALLBACK_API_KEY)
  API->>R: ingest receipt
  R->>S: settle inside receipt transaction
  S->>DB: advisory lock(org:UGX)
  S->>DB: insert voice_usage_quote (ON CONFLICT attempt)
  S->>DB: check wallet balance
  alt sufficient
    S->>DB: insert wallet debit + voice_usage_event
    S->>DB: SETTLED dispatch reservation
  else insufficient
    S->>DB: upsert settlement reconciliation row
    S-->>R: INSUFFICIENT_FUNDS
  end
```

Charging is disabled by default: the API callback ingress requires
`AT_CALLBACK_API_KEY`, and the worker settlement factory returns `undefined`
unless `VOICE_USAGE_BILLING_AUTHORIZED=true`
(`apps/worker/src/callbacks/callback-worker.module.ts:39-43`). The safe default
is no wallet or ledger write.

### B.4 Money and ledger model (simplified)

```mermaid
erDiagram
  ORGANIZATION ||--o{ WALLET_ENTRY : owns
  ORGANIZATION ||--o{ TOP_UP_REQUEST : requests
  ORGANIZATION ||--o{ PAYMENT_INTENT : creates
  ORGANIZATION ||--o{ BILLING_PROFILE : has
  ORGANIZATION ||--o{ VOICE_TARIFF : prices
  ORGANIZATION ||--o{ VOICE_USAGE_QUOTE : quotes
  PAYMENT_INTENT ||--o| WALLET_ENTRY : funds
  PAYMENT_INTENT ||--o{ PAYMENT_ATTEMPT : attempts
  PAYMENT_INTENT ||--o{ PAYMENT_PROVIDER_EVENT : evidence
  VOICE_USAGE_QUOTE ||--o| VOICE_USAGE_EVENT : settles
  VOICE_USAGE_EVENT ||--o| VOICE_USAGE_REVERSAL : reverses
  CALL_ATTEMPT ||--o| CAMPAIGN_DISPATCH_RESERVATION : reserves
```

Core invariants in the database:

- `wallet_entries.amount_minor <> 0`, `currency = 'UGX'`; unique
  `(organization_id, reference)` and `(organization_id, payment_intent_id)`.
  Update, delete and truncate are rejected by
  `reject_billing_history_mutation()`.
- `top_up_requests.amount_minor > 0`, UGX, append-only, unique
  `(organization_id, idempotency_key)`. There is no status column.
- `payment_intents.amount_minor > 0`, UGX, unique
  `(organization_id, idempotency_key)`; `status` and `provider` are free-form
  `VARCHAR`.
- `payment_attempts` is unique on `(payment_intent_id, attempt_no)` and
  `(provider, environment, provider_reference)`.
- `payment_provider_events` is unique on
  `(provider, environment, provider_event_id)`.
- `payment_provider_configurations` enforces credential presence before
  configuration and before activation, an HTTPS callback URL, positive
  `version`, and at most one active environment per provider.
- `voice_tariffs` uses the `DRAFT | APPROVED | REVOKED` enum; rates and
  currency have no database `CHECK`.
- `voice_usage_quotes`, `voice_usage_events`, `voice_usage_reversals` and
  `voice_settlement_reconciliations` enforce positive integer charges, UGX,
  source allowlists and append-only evidence in the settlement migration.

---

## C. Implementation inventory

Classification legend: **IMPLEMENTED AND VERIFIED** — code, tests and evidence
agree; **IMPLEMENTED BUT UNVERIFIED** — code exists but the decisive path was
not exercised; **PARTIALLY IMPLEMENTED** — a known part is missing or
contradicted; **MISSING** — no implementation; **BLOCKED** — cannot be verified
in this audit; **NOT APPLICABLE** — out of scope.

| #   | Component                                        | Classification             | Evidence and notes                                                                                                                                                                     |
| --- | ------------------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Append-only wallet ledger                        | IMPLEMENTED AND VERIFIED   | `wallet_entries` table, `CHECK`s and triggers in `20261019160000_customer_billing_rbac_004`; balance is `SUM`; unique reference and payment-intent keys.                                |
| C2  | Customer wallet and transaction reads            | IMPLEMENTED AND VERIFIED   | `GET /organizations/:id/wallet` and `/wallet/transactions`; `wallet:read`; UGX hardcoded; cursor pagination; service, HTTP and e2e tests.                                              |
| C3  | Billing profile read/update                      | IMPLEMENTED AND VERIFIED   | `GET/PATCH /organizations/:id/billing`; `billing:read` / `billing:update`; validated fields; audit event.                                                                              |
| C4  | Pending top-up requests                          | IMPLEMENTED BUT UNVERIFIED | `POST /wallet/top-ups`; append-only `top_up_requests`; idempotency conflict on replay. No resolution, expiry or confirmation path.                                                     |
| C5  | Platform billing overview and wallet adjustments | IMPLEMENTED AND VERIFIED   | `platform:billing:read` / `platform:billing:refund`; advisory locks, non-negative balance check, append-only entry and audit in one transaction; service, HTTP and e2e tests.          |
| C6  | Payment-provider credential storage              | IMPLEMENTED AND VERIFIED   | AES-256-GCM ciphertext, field names only, no value echo, optimistic version, active-environment uniqueness, audit; cipher and service tests; PostgreSQL e2e constraint tests.          |
| C7  | Provider activation and readiness view           | PARTIALLY IMPLEMENTED      | Activation checks exist, but `productionReady` and `getCollectionReadiness()` are not the environment the payment path uses.                                                          |
| C8  | MTN connection test                              | PARTIALLY IMPLEMENTED      | `POST .../test-connection` exists and the admin button is enabled for MTN, but `MtnMomoClient` always calls the sandbox host and sends `X-Target-Environment: sandbox`.                |
| C9  | Payment intent creation                          | IMPLEMENTED AND VERIFIED   | `POST /organizations/:id/payments/intents`; UGX, positive integer string, UUID idempotency key; unique `(org, key)`; e2e concurrency test.                                             |
| C10 | MTN request-to-pay initiation                    | PARTIALLY IMPLEMENTED      | Service exists, but pins sandbox, ignores `active`, and replay does not compare request fields.                                                                                         |
| C11 | MTN callback verification                        | PARTIALLY IMPLEMENTED      | Independently verifies status, amount and currency before credit; however the endpoint is unauthenticated and the idempotency key is the mutable `externalId`.                          |
| C12 | Wallet credit from a payment                     | PARTIALLY IMPLEMENTED      | Unique `(org, payment_intent_id)` prevents a second entry, but the entry and intent status are written in separate statements.                                                          |
| C13 | MTN reconciliation worker                         | PARTIALLY IMPLEMENTED      | Sandbox-only, runs on every API instance, `MAX(attempt_no)+1` race, stops after 5 attempts without an alert.                                                                           |
| C14 | Payment-provider event evidence                  | PARTIALLY IMPLEMENTED      | One row per `externalId`, upserted; non-terminal and terminal states overwrite each other, so the event log is not a transition history.                                               |
| C15 | Airtel Money                                     | MISSING                    | Contract and credential field names exist; no client, initiation, callback, status check or reconciliation.                                                                            |
| C16 | Manual top-up confirmation / reconciliation      | MISSING                    | No admin endpoint links a `TopUpRequest` to a wallet entry; only a free-standing platform adjustment exists.                                                                           |
| C17 | Subscriptions and plans                          | MISSING                    | No model, endpoint, UI or test. No commercial rule is invented here.                                                                                                                   |
| C18 | Voice tariffs                                    | IMPLEMENTED BUT UNVERIFIED | Draft/approve/revoke, effective-window overlap check, audit. No database `CHECK` on rates/currency and no exclusion constraint; validated only in application code.                      |
| C19 | Pricing resolution and campaign activation       | IMPLEMENTED AND VERIFIED   | Server-side rating, tariff-id version match, spending-cap and balance checks before activation; unit tests.                                                                             |
| C20 | Usage metering and settlement                    | IMPLEMENTED BUT UNVERIFIED | Transactional quote, debit, event and reservation settlement with advisory locks and idempotent replay; worker e2e exists. Production gated off by `VOICE_USAGE_BILLING_AUTHORIZED`.   |
| C21 | Reversals and compensating entries               | IMPLEMENTED AND VERIFIED   | `reverse()` writes one compensating credit plus immutable reversal evidence, idempotent per key.                                                                                        |
| C22 | Settlement reconciliation                        | IMPLEMENTED AND VERIFIED   | Durable `voice_settlement_reconciliations`, due-row retries, `seedReconciliationsFromReceipts`, analytics `LEDGER_MISMATCH` checks.                                                   |
| C23 | Dispatch reservation and pre-dispatch guard      | IMPLEMENTED AND VERIFIED   | Wallet balance minus held reservations, campaign and wallet advisory locks, fail-closed reasons; worker tests.                                                                          |
| C24 | Customer billing UI                              | PARTIALLY IMPLEMENTED      | Wallet, history, profile and pending top-ups render; the MTN form calls a path the BFF proxy does not allow.                                                                            |
| C25 | Platform billing UI                              | IMPLEMENTED AND VERIFIED   | Overview, organizations, payments, reconciliation, audit and adjustment confirmation; UI tests.                                                                                        |
| C26 | Platform payment-settings UI                     | IMPLEMENTED AND VERIFIED   | Provider cards, environment panels, save/activate/deactivate, test connection; UI tests. Copy is stale (see BILL-G-16).                                                                 |
| C27 | Synthetic payment harness                        | NOT APPLICABLE             | `TopUpIntegrationModule` is not imported by `AppModule`; isolated-DB and non-production checks exist; route lacks CSRF/organization guards if ever registered.                         |
| C28 | Production deployment of billing code            | BLOCKED                    | Production runs `cacb133`; billing/payment code is identical to the audit. Provider rows, migration state and flags are not readable from this environment.                             |

---

## D. Verified gap register

Severity: **P0** blocks safe money movement; **P1** breaks a subsystem or a
required control; **P2** hardening or operational correctness; **P3** minor.

### Summary

| ID         | Sev | Component                          | Title                                                                 |
| ---------- | --- | ---------------------------------- | --------------------------------------------------------------------- |
| BILL-G-01  | P0  | MTN environment / activation       | Readiness is PRODUCTION while execution is SANDBOX and ignores `active` |
| BILL-G-02  | P0  | Payment settlement                 | Wallet credit and intent status are not atomic                        |
| BILL-G-03  | P0  | MTN callback                       | Idempotency keyed to a mutable reference; non-terminal states resolved |
| BILL-G-04  | P1  | MTN callback                       | Endpoint is unauthenticated and directly drives provider calls        |
| BILL-G-05  | P1  | Payment intent store               | Tenant check happens after the row update                             |
| BILL-G-06  | P1  | Web BFF                            | Payment routes absent from the proxy allowlist                        |
| BILL-G-07  | P1  | MTN initiation                     | Replay does not compare amount, currency or phone                     |
| BILL-G-08  | P1  | Reconciliation worker              | Per-instance polling, sandbox-only, attempt-number race, no alert     |
| BILL-G-09  | P2  | Voice tariff schema                | No database checks or overlap exclusion constraint                    |
| BILL-G-10  | P2  | Platform adjustments               | Accepts non-UGX currency that the database rejects                    |
| BILL-G-11  | P2  | Payment intent schema              | Free-form status with no transition constraint                        |
| BILL-G-12  | P2  | Intent / top-up lifecycle          | No expiry path; `EXPIRED` is never produced                           |
| BILL-G-13  | P2  | Top-up requests                    | No confirmation or reconciliation path; pending forever               |
| BILL-G-14  | P2  | Spending cap                       | Checked only at activation, not during dispatch or settlement         |
| BILL-G-15  | P2  | Provider settlement                | No reconciliation of provider settlement or fees                      |
| BILL-G-16  | P2  | Documentation                      | README, ADR 0024 and code comments contradict the implementation      |
| BILL-G-17  | P2  | Callback credit                    | `purpose` is not checked before crediting a wallet                    |
| BILL-G-18  | P2  | Reconciliation operations          | Exhausted or failed reconciliation is not alerted                     |
| BILL-G-19  | P3  | Synthetic harness                  | Route lacks CSRF/organization guards if the module is ever registered |
| BILL-G-20  | P3  | Callback lookup                    | Global idempotency lookup where uniqueness is per organization        |

### BILL-G-01 — P0 — Provider environment and activation are not enforced end-to-end

- **Component:** `BillingService.collectionStatus`,
  `MtnPaymentInitiationService`, `MtnCallbackProcessor`,
  `MtnReconciliationWorker`, `MtnMomoClient`, `PaymentProvidersService`.
- **Source evidence:**
  - `apps/api/src/billing/billing.service.ts:62-73` — collection is available
    only when the provider view is `PRODUCTION`, active, configured, verified
    and `productionReady`.
  - `apps/api/src/payments/mtn-payment-initiation.service.ts:19,88,105,167` —
    initiation always reads, decrypts and persists `SANDBOX`.
  - `apps/api/src/payments/mtn-callback-processor.ts:23,67,101,111,220` —
    callback idempotency, config lookup, decryption and event recording always
    use `SANDBOX`.
  - `apps/api/src/payments/mtn-reconciliation.worker.ts:20,111-112,137,145,226,262`
    — the scan and its provider calls are restricted to
    `provider = MTN_MOMO AND environment = SANDBOX`.
  - `apps/api/src/payments/mtn-momo.client.ts:57,61,122,130,158,165` — the
    token, request-to-pay and status calls hardcode the sandbox host and
    `X-Target-Environment: sandbox`.
  - `apps/api/src/payments/mtn-payment-initiation.service.ts:88-98` — the
    stored configuration's `active` flag is never checked; credentials alone
    are enough to initiate.
  - `apps/api/src/payments/payment-providers.service.ts:304-306` — readiness is
    computed from `MTN_MOMO/PRODUCTION`.
- **Current behaviour:** the UI is told collection is ready only for a
  production configuration, but every execution path uses the sandbox
  configuration and sandbox host. Because at most one environment per provider
  can be active, a production activation cannot coexist with an active sandbox;
  yet a deactivated sandbox row with credentials is still sufficient for
  initiation.
- **Expected behaviour:** one authoritative environment is selected (from the
  active provider configuration) and used consistently by readiness,
  initiation, the provider client, callback verification and reconciliation.
  Execution must fail closed unless that configuration is active, configured and
  its credentials can be decrypted.
- **Impact:** production cannot collect correctly. If a sandbox row exists and
  a production row is active, the UI can advertise collection while requests are
  sent to the sandbox; if only sandbox is active, the UI never offers
  collection. Either combination is unsafe or unusable. Test connection for a
  production configuration reports against the sandbox host.
- **Resolution:** introduce an explicit environment resolution step (or a
  `providerEnvironment` setting) and remove all `SANDBOX` constants from the
  payment path; require `active` in initiation, callback and reconciliation.
- **Dependencies:** product decision on whether sandbox and production may both
  be configured in one deployment (BILL-D-01).
- **Acceptance criteria:**
  - A production-configured, active environment is used for initiation, status
    verification, callback evidence and reconciliation.
  - A non-active or unconfigured environment is rejected before any provider
    call, with a stable error code.
  - Tests prove environment selection by exercising the services, not by
    inspecting a fake store.
  - No payment-path source contains a hardcoded environment or sandbox host.

### BILL-G-02 — P0 — Wallet credit and intent status are not atomic

- **Component:** `PrismaPaymentIntentStore.creditWallet`,
  `MtnCallbackProcessor`, `MtnReconciliationWorker`.
- **Source evidence:**
  - `apps/api/src/payments/prisma-payment-intents.store.ts:118-136` —
    `walletEntry.create` then `paymentIntent.update` in separate statements,
    outside a transaction.
  - `apps/api/src/payments/mtn-callback-processor.ts:183-184` — the processor
    calls `creditWallet()` and then updates the status to `SUCCEEDED` again.
  - `apps/api/src/payments/mtn-reconciliation.worker.ts:201-232` — the
    reconciliation credit is transactional, but the worker's status update is
    separate (see BILL-G-08).
- **Current behaviour:** a process failure, timeout or constraint error between
  the two writes leaves a wallet entry with an intent that is not `SUCCEEDED`.
  A retry attempts a second wallet entry and fails on
  `wallet_entries_organization_id_payment_intent_id_key` instead of recognising
  the existing credit and completing the status transition.
- **Expected behaviour:** the credit, the `SUCCEEDED` transition and the
  verified provider event are one database transaction, and a replay is
  idempotent.
- **Impact:** a customer can pay and receive a ledger credit while the intent
  remains `INITIATED`, `VERIFYING` or `RECONCILIATION_REQUIRED`; reconciliation
  then sees an unresolved intent and reports a duplicate/conflict. Operational
  response is a manual ledger investigation, which AGENTS.md forbids doing by
  direct row edits.
- **Resolution:** move the credit into a single `$transaction` that inserts the
  entry, sets the terminal status conditionally, and records the event; on a
  unique conflict, read the existing entry and complete the transition instead
  of throwing.
- **Dependencies:** BILL-G-03 (terminal-state semantics).
- **Acceptance criteria:**
  - Concurrent and repeated callback/reconciliation for one intent produce
    exactly one wallet entry and a `SUCCEEDED` intent.
  - An injected failure after the entry insert leaves neither the entry nor the
    status committed.
  - A replay after a committed credit returns the original result, not a 500.
  - A PostgreSQL e2e test proves both properties.

### BILL-G-03 — P0 — Callback idempotency is keyed to a mutable reference and resolves non-terminal states

- **Component:** `MtnCallbackProcessor`, `PaymentProviderEvent`,
  `MtnReconciliationWorker`.
- **Source evidence:**
  - `apps/api/src/payments/mtn-callback-processor.ts:62-79` — the duplicate
    guard treats any `verified === true` event for `externalId` as resolved.
  - `apps/api/src/payments/mtn-callback-processor.ts:165-190` — provider
    `PENDING` and `FAILED` states are recorded with `verified = true`; `PENDING`
    moves the intent to `VERIFYING`, `FAILED` moves it to `FAILED`.
  - `apps/api/src/payments/mtn-callback-processor.ts:209-240` — the event is
    upserted on `(provider, environment, externalId)`, so later statuses
    overwrite earlier evidence; there is one row per intent, not one per
    notification or transition.
  - `apps/api/src/payments/mtn-reconciliation.worker.ts:113` — only `PENDING`,
    `INITIATED`, `VERIFYING` and `RECONCILIATION_REQUIRED` are rescanned;
    `FAILED` is terminal and never revisited.
- **Current behaviour:** if MTN first reports `PENDING` (or a provisional
  `FAILED`) and later reports `SUCCESSFUL`, the later callback returns
  `already_resolved`. A `PENDING` intent can be recovered by the reconciliation
  worker, but a `FAILED` intent cannot. Event history is lost because the row is
  overwritten.
- **Expected behaviour:** idempotency is scoped to a provider notification or
  provider reference, not to a mutable status; a terminal state is written only
  from an authoritative terminal status; non-terminal callbacks remain
  re-verifiable; evidence is append-only per transition or per notification.
- **Impact:** a customer can be debited by MTN while the wallet is never
  credited, with no automatic recovery once the intent is `FAILED`. This is a
  direct financial-loss path.
- **Resolution:** distinguish "callback verified" from "transaction resolved";
  key event rows by a provider notification identifier (or permit multiple
  transitions per intent); only short-circuit on a terminal success; allow a
  later terminal status to supersede a provisional one, with an audited
  transition and a compensating path if a credit was already written.
- **Dependencies:** BILL-G-02 (atomic credit), BILL-G-04 (callback trust).
- **Acceptance criteria:**
  - A `PENDING` then `SUCCESSFUL` callback sequence credits exactly once.
  - A provisional `FAILED` then `SUCCESSFUL` sequence credits exactly once and
    records both transitions.
  - A repeated `SUCCESSFUL` callback does not write a second entry.
  - Event evidence for each notification or transition is retained.
  - Tests exercise the real processor state machine, not a fake store.

### BILL-G-04 — P1 — The callback endpoint is unauthenticated and directly drives provider calls

- **Component:** `MtnCallbackController`, `MtnCallbackProcessor`.
- **Source evidence:**
  - `apps/api/src/payments/mtn-callback.controller.ts:13-41` — `POST
    /payments/mtn/callback` has no guard, signature check, IP allowlist or
    shared secret. It accepts a body, resolves an intent by `externalId` and
    invokes the processor.
  - `apps/api/src/payments/mtn-callback-processor.ts:92-144` — any caller who
    supplies a known `externalId` causes a provider token request and a
    transaction-status request, and can write `OWNERSHIP_MISMATCH`,
    `PROVIDER_NOT_CONFIGURED`, `CREDENTIAL_DECRYPTION_FAILED`,
    `PROVIDER_AUTH_FAILED` or `PROVIDER_STATUS_FAILED` event rows.
  - `apps/api/src/payments/mtn-callback-processor.ts:146-162` — the credit
    decision still depends on the independently fetched MTN status, amount and
    currency, not on the callback body.
- **Current behaviour:** anyone who can reach the API and knows or guesses an
  `externalId` can make the API call MTN and write provider-event rows. MTN's
  authoritative status is the saving control, so a forged `SUCCESSFUL` body
  cannot credit a wallet on its own.
- **Expected behaviour:** provider callbacks are authenticated (signature or
  IP allowlist) before any persistence or outbound work, and verification
  remains independent of the callback body.
- **Impact:** unauthenticated write amplification, provider-API quota
  consumption, log/event pollution and a denial-of-service lever. No direct
  credit is possible today, but the endpoint is publicly reachable in
  production.
- **Resolution:** enforce MTN's signature mechanism or an allowlisted source
  plus a shared secret before any lookup or write, and rate-limit the route.
- **Dependencies:** MTN contract confirmation (BILL-D-08).
- **Acceptance criteria:**
  - Unsigned/untrusted callbacks are rejected before any database write or
    provider call.
  - A valid callback still re-verifies status, amount and currency.
  - Tests cover rejected and accepted callbacks.

### BILL-G-05 — P1 — Tenant check happens after the row update

- **Component:** `PrismaPaymentIntentStore`.
- **Source evidence:**
  - `apps/api/src/payments/prisma-payment-intents.store.ts:83-92` —
    `update({ where: { id } })`, then `if (updated.organizationId !==
    organizationId) throw`.
  - `apps/api/src/payments/prisma-payment-intents.store.ts:94-109` — the same
    pattern for provider reference.
  - `apps/api/src/payments/prisma-payment-intents.store.ts:128-134` — the
    wallet-credit path also updates the intent by `id` and only then compares
    the returned organization.
- **Current behaviour:** a caller that supplies the wrong organization mutates
  another tenant's intent and then throws. The mutation is already committed.
- **Expected behaviour:** the organization is part of the `where` clause, or the
  update is scoped with `updateMany` and a zero-row result is treated as
  not-found/denied before any write.
- **Impact:** violates the tenant-isolation rule in AGENTS.md. Exploitation
  requires knowing an intent UUID, but the control must not depend on UUID
  secrecy. Current tests cover the fake store, not the real store's ordering.
- **Resolution:** scope every update by `organizationId` and remove the
  post-update assertion.
- **Dependencies:** none.
- **Acceptance criteria:**
  - A mismatched organization produces no row change.
  - PostgreSQL e2e asserts the untouched row.
  - The lifecycle cross-tenant test exercises the real store.

### BILL-G-06 — P1 — Payment routes are absent from the web BFF allowlist

- **Component:** `apps/web` BFF proxy.
- **Source evidence:**
  - `apps/web/src/lib/mtn-top-up.ts:55` — the browser posts to
    `/organizations/:id/payments/mtn/top-up`.
  - `apps/web/src/app/api/[...path]/allowlist.ts:36-41` — only wallet, billing,
    spending-cap and top-up routes are listed; no `/payments/*` route is present.
  - `apps/web/src/lib/api-target.ts:15-21` — the default browser base is
    `/api`, so the request goes through the proxy.
- **Current behaviour:** the MTN top-up form submits a path the proxy rejects.
  The implemented payment UI cannot reach the API through the web application.
- **Expected behaviour:** the BFF allowlist includes the two customer payment
  routes with the same CSRF/idempotency header forwarding as other mutations,
  or the flow uses a dedicated server action with equivalent checks.
- **Impact:** the only customer-facing collection path is non-functional, so
  readiness cannot be exercised end-to-end. This also explains why browser
  coverage never caught the payment defects.
- **Resolution:** add the routes to the allowlist and cover them in the proxy
  allowlist test, then add a browser test for the top-up journey.
- **Dependencies:** BILL-G-01 (a working environment makes the journey
  meaningful).
- **Acceptance criteria:**
  - The proxy allowlist test asserts both payment routes.
  - A browser test submits a top-up and receives the API response.
  - Non-allowlisted payment paths remain rejected.

### BILL-G-07 — P1 — Idempotent initiation replay does not compare the request

- **Component:** `MtnPaymentInitiationService`.
- **Source evidence:**
  - `apps/api/src/payments/mtn-payment-initiation.service.ts:67-75` — an
    existing intent is returned with its status and reference, without checking
    the new amount, currency or phone number.
  - `apps/api/src/payments/prisma-payment-intents.store.ts:31-40` — the store's
    `createPending` path does compare and rejects a mismatch.
- **Current behaviour:** a caller reusing an idempotency key for a different
  amount or phone receives the earlier intent as if the new request succeeded.
- **Expected behaviour:** a replay with identical fields returns the original
  result; a replay with different fields returns `idempotency_conflict`.
- **Impact:** misleading success, support disputes, and an audit trail that
  cannot be tied to the request the customer believes they made. There is no
  second charge because the provider call is skipped.
- **Resolution:** compare amount, currency and normalized phone before
  returning the existing intent.
- **Dependencies:** none.
- **Acceptance criteria:**
  - Same-key/same-fields replay returns the original intent.
  - Same-key/different-fields returns `409 idempotency_conflict`.
  - The test asserts no second provider call.

### BILL-G-08 — P1 — Reconciliation worker execution model is unsafe

- **Component:** `MtnReconciliationWorker`.
- **Source evidence:**
  - `apps/api/src/payments/mtn-reconciliation.worker.ts:49-64` — every API
    instance starts a 30-second interval on bootstrap; there is no leader
    election, lease or distributed lock.
  - `apps/api/src/payments/mtn-reconciliation.worker.ts:111-117` — only
    sandbox intents and at most five attempts.
  - `apps/api/src/payments/mtn-reconciliation.worker.ts:247-263` —
    `SELECT MAX(attempt_no)+1` followed by `create`, which races on
    `(payment_intent_id, attempt_no)`.
  - `apps/api/src/payments/mtn-reconciliation.worker.ts:201-232` — credit is
    transactional, but the status update is outside that transaction.
- **Current behaviour:** each instance independently scans and calls MTN for
  the same intents; concurrent instances can pick the same attempt number and
  fail the unique constraint; exhausted attempts are only logged.
- **Expected behaviour:** one worker owns a scan (lease or advisory lock),
  attempt insertion is conflict-safe, the environment is configuration-driven,
  and exhaustion produces an alert/metric and an explicit terminal state.
- **Impact:** duplicate provider calls, noisy unique violations, missed
  reconciliation and stuck intents; more instances make it worse.
- **Resolution:** add a PostgreSQL advisory lock or a dedicated worker role,
  use an atomic attempt counter/upsert, and expose reconciliation metrics and
  alert thresholds.
- **Dependencies:** BILL-G-01, BILL-G-02, BILL-G-18.
- **Acceptance criteria:**
  - Two concurrent scans perform one provider call per intent.
  - Attempt insertion never throws a unique-constraint error under
    concurrency.
  - Exhaustion is observable and recorded.
  - Production-environment intents are reconcilable.

### BILL-G-09 — P2 — Voice tariff schema has no database checks or overlap exclusion

- **Component:** `voice_tariffs`, `VoiceTariffService`.
- **Source evidence:** `packages/database/prisma/migrations/20261202000000_voice_tariffs_and_spending_cap/migration.sql`
  defines `currency`, `rate_per_second_minor` and
  `customer_charge_minor` without `CHECK`s; the service validates range and
  overlap in `apps/api/src/pricing/voice-tariff.service.ts:24-33,113-133`.
- **Current behaviour:** application validation is the only guard. Direct SQL or
  a future service can insert a negative rate, a non-UGX currency, an inverted
  effective window, or two approved tariffs covering the same period.
- **Expected behaviour:** the database enforces non-negative/positive amounts,
  UGX, `effective_from < effective_until`, and no overlapping approved window
  per organization/provider.
- **Impact:** a bad tariff can produce wrong charges or make activation fail
  unpredictably. Concurrency can approve overlapping tariffs between the
  application check and commit.
- **Resolution:** add `CHECK` constraints and a PostgreSQL exclusion constraint
  (or a serializable transaction with a unique overlap key) in a reviewed
  migration.
- **Dependencies:** migration review (AGENTS.md 12).
- **Acceptance criteria:**
  - Invalid inserts fail at the database.
  - Concurrent approvals cannot produce overlapping approved tariffs.
  - Migration is reviewed and added to `infrastructure/migrations-reviewed.json`.

### BILL-G-10 — P2 — Platform adjustment accepts a currency the database rejects

- **Component:** `BillingAdminService`, `wallet_entries`.
- **Source evidence:**
  - `apps/api/src/billing-admin/billing-admin.service.ts:260-263` — accepts any
    `/^[A-Z]{3}$/` currency.
  - `packages/database/prisma/migrations/20261019160000_customer_billing_rbac_004/migration.sql`
    — `wallet_entries.currency CHECK (currency = 'UGX')`.
- **Current behaviour:** an adjustment in `USD` passes request validation and
  then fails at the database, surfacing as a 500.
- **Expected behaviour:** unsupported currencies are rejected with a 400 and a
  stable code, or the ledger becomes currency-registry driven.
- **Impact:** operator-facing 500 with no audit evidence for the rejected
  attempt; no financial mutation occurs.
- **Resolution:** validate against the supported currency list before the
  transaction.
- **Dependencies:** BILL-D-07 (currency roadmap).
- **Acceptance criteria:**
  - Non-UGX returns `400 unsupported_currency`.
  - No wallet entry or success audit is written.

### BILL-G-11 — P2 — Payment intent status is free-form

- **Component:** `payment_intents`, `PaymentIntentStatus`.
- **Source evidence:** `packages/database/prisma/schema.prisma:813-819` declares
  `status String @db.VarChar(32)`; the migration has no `CHECK`; the code uses
  `PENDING | INITIATED | VERIFYING | SUCCEEDED | FAILED | EXPIRED |
  RECONCILIATION_REQUIRED` (`apps/api/src/payments/payment-intents.store.ts:1`).
- **Current behaviour:** any 32-character string can be written; there is no
  transition guard.
- **Expected behaviour:** the database constrains the value, and application
  transitions are explicit and tested.
- **Impact:** a typo or a future code path can create an unreconcilable state.
- **Resolution:** add a `CHECK`/enum and a transition table.
- **Dependencies:** BILL-G-03.
- **Acceptance criteria:**
  - Invalid statuses fail at the database.
  - Every allowed transition has a test; disallowed transitions are rejected.

### BILL-G-12 — P2 — No expiry path for intents or top-up requests

- **Component:** `PaymentIntent`, `TopUpRequest`.
- **Source evidence:** `EXPIRED` exists in the status union, but no scheduler or
  service writes it; `top_up_requests` has no status column and no expiry.
- **Current behaviour:** pending intents and requests remain pending
  indefinitely.
- **Expected behaviour:** an owner-approved expiry policy is applied by a job
  and reflected in the UI.
- **Impact:** stale pending lists, ambiguous customer state, and unbounded
  reconciliation work.
- **Resolution:** define and implement the policy (BILL-D-03).
- **Dependencies:** BILL-D-03.
- **Acceptance criteria:**
  - Expired intents/requests transition once and are visible as expired.
  - The job is idempotent and does not touch terminal successes.

### BILL-G-13 — P2 — Top-up requests have no resolution path

- **Component:** customer top-ups, platform billing admin.
- **Source evidence:** `TopUpRequest` is append-only with no status; the
  customer view hardcodes `status: 'PENDING'`
  (`apps/api/src/billing/billing.service.ts:127-133`); the platform admin can
  only make a free-standing wallet adjustment.
- **Current behaviour:** a submitted request never becomes confirmed or
  rejected, and no ledger entry references it.
- **Expected behaviour:** either an audited admin confirmation links the
  request to a wallet entry, or the product removes the pending-request UI.
- **Impact:** customers see "Pending" forever; support cannot distinguish a
  request from a completed payment.
- **Resolution:** owner decision and, if retained, an idempotent confirmation
  endpoint that writes a ledger entry with the request id as reference.
- **Dependencies:** BILL-D-02, BILL-D-03.
- **Acceptance criteria:**
  - A request can be confirmed or rejected exactly once, with audit evidence.
  - The customer view shows the final state.
  - A confirmation cannot credit twice.

### BILL-G-14 — P2 — Spending cap is only an activation estimate check

- **Component:** campaign activation, dispatch guard, settlement.
- **Source evidence:** `apps/api/src/campaigns/campaign-activation.service.ts:145-152`
  rejects an estimate above the cap; the dispatch guard
  (`apps/worker/src/reliability/dispatch-guard.service.ts:79-99`) checks wallet
  balance and held reservations only; settlement
  (`packages/telephony/src/usage-settlement.ts:616-635`) checks balance, not the
  organization cap.
- **Current behaviour:** the cap bounds the pre-activation estimate. Actual
  usage after activation can exceed it.
- **Expected behaviour:** the cap is either explicitly an activation control
  (documented) or enforced during dispatch/settlement.
- **Impact:** an organization can spend beyond the cap if calls run longer than
  estimated or a campaign is resumed.
- **Resolution:** product decision, then either document the semantics or
  enforce the cap in the dispatch/settlement transaction.
- **Dependencies:** BILL-D-04.
- **Acceptance criteria:**
  - The chosen semantics are documented and tested.
  - If enforced, a campaign stops before the cap is exceeded.

### BILL-G-15 — P2 — No provider settlement or fee reconciliation

- **Component:** MTN top-up credit.
- **Source evidence:** `creditWallet` credits exactly `intent.amountMinor`
  (`apps/api/src/payments/prisma-payment-intents.store.ts:118-127`); no
  provider fee, settlement report or net-cash reconciliation exists.
- **Current behaviour:** the wallet is credited gross; provider fees and
  settlement timing are not represented.
- **Expected behaviour:** owner decides whether fees are tracked, and a
  read-only settlement reconciliation compares provider reports with ledger
  credits.
- **Impact:** the ledger is correct for customer balances but cannot prove cash
  settlement; finance cannot reconcile fees.
- **Resolution:** add a read-only reconciliation report first; only add fee
  entries if the owner requires them.
- **Dependencies:** BILL-D-05.
- **Acceptance criteria:**
  - A documented reconciliation compares provider settlement to credits.
  - Differences are reported, never silently adjusted.

### BILL-G-16 — P2 — Documentation contradicts the implementation

- **Component:** README, ADR 0024, controller and UI comments.
- **Source evidence:**
  - `README.md:210-213` — "Payment collection is not integrated", "Invoices and
    usage charging are not implemented".
  - `README.md:232-236` — "No MTN or Airtel client is linked", "Test connection
    is disabled", "no payment, callback, wallet credit or reconciliation path is
    implemented", and the migration "is not in the reviewed-migrations manifest".
  - `README.md:169` — `apps/payments` is still labelled `[reserved]`.
  - `apps/api/src/payments/payment-providers.controller.ts:33-36` — says there
    is deliberately no test-connection route; the route exists at line 94.
  - `apps/admin/src/app/settings/payments/payments-ui.tsx:13-17` — the module
    comment says connection testing is rendered disabled because no client is
    linked, while the API now returns `connectionTesting.available = true`
    (`apps/api/src/payments/payment-providers.service.ts:32-38`) and the panel
    enables the button for MTN with configured credentials
    (`payments-ui.tsx:479-484`).
  - `apps/admin/src/app/settings/payments/payments-ui.spec.tsx:21-24,88-110` —
    the UI test fixture hardcodes `available: false` and asserts the old copy,
    so it cannot detect that the API enabled testing.
  - `docs/adr/0024-payment-provider-credential-configuration.md:3-4,69-73` —
    says the migration is absent from the manifest and there is no test route;
    `infrastructure/migrations-reviewed.json` contains
    `20261030120000_payment_provider_configuration`.
- **Current behaviour:** operators reading the documents would conclude that no
  payment client, callback, reconciliation or connection test exists.
- **Expected behaviour:** documentation states what is implemented, what is
  disabled by default, and which controls gate activation.
- **Impact:** release and incident decisions are made on false premises. This
  is a safety issue, not cosmetic drift.
- **Resolution:** correct README, ADR 0024 and code comments in a dedicated
  documentation change with the same review bar as code.
- **Dependencies:** none.
- **Acceptance criteria:**
  - Every statement above matches the code at the audited SHA.
  - The migration manifest statement is accurate.
  - The stale comments are removed.

### BILL-G-17 — P2 — Callback credit does not verify the intent purpose

- **Component:** `MtnCallbackProcessor`, `PrismaPaymentIntentStore.creditWallet`.
- **Source evidence:** `PaymentIntent.purpose` is stored
  (`apps/api/src/payments/mtn-payment-initiation.service.ts:81`), but the
  callback credit path never checks it
  (`apps/api/src/payments/mtn-callback-processor.ts:171-184`).
- **Current behaviour:** any intent that reaches this path is credited to the
  wallet, regardless of purpose.
- **Expected behaviour:** only `WALLET_TOP_UP` intents may credit a wallet.
- **Impact:** latent. Today all created intents are top-ups, but a future
  purpose (subscription, invoice) would silently fund the wallet.
- **Resolution:** assert purpose before credit and fail closed otherwise.
- **Dependencies:** BILL-D-06.
- **Acceptance criteria:**
  - A non-top-up intent is rejected before credit.
  - A test covers the guard.

### BILL-G-18 — P2 — Reconciliation exhaustion and payment failures are not alerted

- **Component:** reconciliation worker, observability.
- **Source evidence:** `apps/api/src/payments/mtn-reconciliation.worker.ts:22,117,236-243`
  logs failures and stops after five attempts; no metric, alert or operator
  queue is written.
- **Current behaviour:** a stuck payment is visible only in logs.
- **Expected behaviour:** exhaustion produces a durable operator signal and an
  alertable metric.
- **Impact:** paid-but-uncredited cases can persist unnoticed.
- **Resolution:** emit a metric and a durable reconciliation record; add an
  alert threshold.
- **Dependencies:** BILL-G-08.
- **Acceptance criteria:**
  - Exhaustion is visible in metrics and an operator surface.
  - The alert fires in a test or a documented drill.

### BILL-G-19 — P3 — Synthetic payment route would lack CSRF and organization guards if registered

- **Component:** `TopUpIntegrationModule`.
- **Source evidence:** `apps/api/src/payments/top-up-integration.controller.ts:20-21`
  uses `SessionGuard` only; the module is not imported by `AppModule`.
- **Current behaviour:** not reachable in any deployed application.
- **Expected behaviour:** if ever registered, the route must carry CSRF,
  organization scope, terms and the isolated-environment guard.
- **Impact:** latent; a future registration would expose a session-only write.
- **Resolution:** add the guards before registration, or keep the module
  permanently test-only and document that.
- **Dependencies:** none.
- **Acceptance criteria:**
  - The route cannot be registered without the guards, or a test asserts the
    guards.

### BILL-G-20 — P3 — Callback resolves intents with a global key

- **Component:** `PrismaPaymentIntentStore.findByIdempotencyKeyGlobal`.
- **Source evidence:** `apps/api/src/payments/prisma-payment-intents.store.ts:69-74`
  uses `findFirst({ where: { idempotencyKey } })`, while uniqueness is
  `(organizationId, idempotencyKey)`.
- **Current behaviour:** the callback derives organization context from a global
  lookup.
- **Expected behaviour:** resolve by provider reference (unique per provider and
  environment) or by `(organization, key)`.
- **Impact:** theoretical cross-organization resolution if a key is reused or
  crafted; provider verification still prevents a wrong credit.
- **Resolution:** add a provider-reference lookup and use it on the callback
  path.
- **Dependencies:** none.
- **Acceptance criteria:**
  - Callback resolution is unique across organizations.
  - A duplicate key across organizations cannot select the wrong intent.

---

## E. Financial integrity assessment

### E.1 Controls verified as sound

| Control                                | Evidence                                                                                                                               | Assessment |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Append-only ledger                     | `wallet_entries` update/delete/truncate triggers; `top_up_requests` same; usage tables same                                             | Sound      |
| Balance is a projection                | `SUM(amount_minor)` in reads, dispatch guard, admin adjustments and settlement                                                          | Sound      |
| Integer minor units                    | `BIGINT` + JavaScript `bigint`; decimal strings over HTTP; no float in reviewed paths                                                   | Sound      |
| Currency is part of the amount         | DB `CHECK (currency = 'UGX')` on ledger, top-ups and intents; customer APIs reject non-UGX (platform adjustment validates late — BILL-G-10) | Sound at the database; one late-validation gap |
| No negative balance                    | Admin adjustment checks under advisory lock; settlement checks under the same org/currency lock and records reconciliation on shortfall | Sound in application code; not a DB constraint |
| Idempotent credit                      | Unique `(organization_id, payment_intent_id)` on `wallet_entries`                                                                       | Prevents double credit, but recovery is broken (BILL-G-02) |
| Compensating corrections               | `reverse()` writes a credit plus immutable reversal evidence                                                                            | Sound      |
| Tenant scoping                         | Composite keys and FKs; queries take organization id                                                                                    | Mostly sound; BILL-G-05 violates update ordering |
| Audit of financial mutations           | Admin adjustment writes entry and audit in one transaction; provider configuration writes audit in the row transaction                  | Sound      |
| Secrets                                | AES-GCM envelope, field names only, no value echo, no default key                                                                       | Sound      |

### E.2 Weak points

1. **Payment credit is not a single financial event.** BILL-G-02 splits a
   ledger write and a state change. The ledger can be correct while the payment
   state is wrong, which is exactly the condition reconciliation is supposed to
   detect but cannot repair automatically.
2. **Callback evidence is not append-only per transition.** BILL-G-03
   overwrites the only evidence row. The audit trail cannot show that a payment
   moved from `PENDING` to `FAILED` to `SUCCESSFUL`.
3. **The provider environment is ambiguous.** BILL-G-01 means the system cannot
   state which provider environment a credit came from with confidence, because
   readiness and execution disagree.
4. **Top-up requests are not financial events.** BILL-G-13 leaves a durable
   customer intent with no resolution. This is acceptable only if the product
   explicitly treats it as a support ticket.
5. **Fees and settlement are outside the ledger.** BILL-G-15 is acceptable for
   customer balances but insufficient for finance reconciliation.
6. **Negative balances are prevented by code, not by the database.** A future
   code path that inserts a debit without the advisory lock could overdraw.
   Individual entries are legitimately negative (they are debits), so a blanket
   `amount_minor > 0` constraint is not appropriate; the non-negative balance
   invariant must remain in the locked application path.

### E.3 Money-path conclusion

Usage settlement and platform adjustments are the strongest parts of the
system: both are transactional, advisory-locked, idempotent and covered by
tests. Payment collection is the weak part: it is environment-ambiguous,
non-atomic at the credit boundary, and its callback state machine can lose a
successful payment. The ledger itself can be trusted; the path that funds it
cannot yet be.

---

## F. Verified RBAC matrix

Source of truth: `packages/auth/src/permissions.ts`. Route enforcement was
checked against the controllers and `apps/api/test/route-guards.spec.ts`.

### F.1 Organization roles

| Capability                         | OWNER | ADMIN | BILLING | CAMPAIGN_MANAGER | VIEWER |
| ---------------------------------- | :---: | :---: | :-----: | :--------------: | :----: |
| `organization:read`                |  yes  |  yes  |   yes   |       yes        |  yes   |
| `organization:update`              |  yes  |  yes  |    -    |        -         |   -    |
| `ownership:transfer`               |  yes  |   -   |    -    |        -         |   -    |
| `member:*`                         |  yes  |  yes  |    -    |        -         |  read  |
| `campaign:read`                    |  yes  |  yes  |    -    |       yes        |  yes   |
| `campaign:create/update/delete`    |  yes  |  yes  |    -    |       yes        |   -    |
| `campaign:launch/pause/resume/cancel` | yes |  yes  |    -    |       yes        |   -    |
| `audio:read`                       |  yes  |  yes  |    -    |       yes        |  yes   |
| `audio:create`                     |  yes  |  yes  |    -    |       yes        |   -    |
| `contact:*`                        |  yes  |  yes  |    -    |       yes        |   -    |
| `reporting:read`                   |  yes  |  yes  |    -    |       yes        |  yes   |
| `billing:read`                     |  yes  |   -   |   yes   |        -         |   -    |
| `billing:update`                   |  yes  |   -   |   yes   |        -         |   -    |
| `wallet:read`                      |  yes  |   -   |   yes   |        -         |   -    |

Notes:

- ADMIN deliberately has no billing or wallet permission. An admin cannot
  delegate `BILLING` because delegation requires the actor to hold every target
  permission and strictly more permissions
  (`packages/auth/src/permissions.ts:284-317`).
- Custom roles cannot delegate billing or wallet permissions; only the
  `CUSTOM_ROLE_DELEGABLE_PERMISSIONS` list is grantable
  (`packages/auth/src/permissions.ts:66-75`).
- Spending-cap updates require `billing:update`
  (`apps/api/src/organizations/organizations.controller.ts:165-177`).

### F.2 Platform roles

| Capability                    | PLATFORM_OWNER | BILLING_ADMIN | SUPPORT_ADMIN | OPERATIONS_ADMIN | TECHNICAL_ADMIN | AUDITOR |
| ----------------------------- | :------------: | :-----------: | :-----------: | :--------------: | :-------------: | :-----: |
| `platform:billing:read`       |      yes       |      yes      |       -       |        -         |        -        |    -    |
| `platform:billing:refund`     |      yes       |      yes      |       -       |        -         |        -        |    -    |
| `platform:payments:read`      |      yes       |       -       |       -       |        -         |        -        |    -    |
| `platform:payments:configure` |      yes       |       -       |       -       |        -         |        -        |    -    |
| `platform:support:diagnostics`|      yes       |       -       |      yes      |        -         |        -        |    -    |
| `platform:tenant:read`        |      yes       |       -       |      yes      |       yes        |        -        |  yes    |
| `platform:tenant:suspend`     |      yes       |       -       |       -       |       yes        |        -        |    -    |

Notes:

- Payment-provider credentials, including test connection, are reachable only
  by `PLATFORM_OWNER`
  (`apps/api/src/payments/payment-providers.controller.ts:44-98`).
- Billing Admin wallet adjustments require `platform:billing:refund`
  (`apps/api/src/billing-admin/billing-admin.controller.ts:80-83`).
- SUPPORT_ADMIN's wallet reach is read-only diagnostics totals; it cannot read
  transaction rows or mutate a ledger.
- AUDITOR is read-only and has no billing permission.
- `route-guards.spec.ts` writes the expected permission for every organization
  route literally, so a new billing route without a declared permission fails
  the suite.

### F.3 Guard pattern

All customer billing and payment mutations use
`SessionGuard + OrganizationGuard + CsrfGuard`, `@RequireAcceptedTerms()` and a
`@RequireOrganizationPermission(...)`. The MTN callback is the deliberate
exception and is currently unauthenticated (BILL-G-04). Platform routes use
`SessionGuard + PlatformGuard`, with `CsrfGuard` on mutations.

---

## G. Test coverage matrix

Legend: **U** unit, **H** HTTP/guard, **E** PostgreSQL e2e, **B** browser/UI.

| Area                                  | U | H | E | B | Coverage assessment                                                                 |
| ------------------------------------- | - | - | - | - | ----------------------------------------------------------------------------------- |
| Wallet read / pagination              | ✓ | ✓ | ✓ | ✓ | Good.                                                                               |
| Billing profile                       | ✓ | ✓ | ✓ | ✓ | Good.                                                                               |
| Top-up request + idempotency           | ✓ | ✓ | ✓ | ✓ | Good for creation; no resolution test (BILL-G-13).                                   |
| Platform adjustments                  | ✓ | ✓ | ✓ | ✓ | Strong: locks, overdraft, idempotency, audit. Non-UGX 500 untested (BILL-G-10).       |
| Provider credentials / cipher         | ✓ | ✓ | ✓ | ✓ | Strong, including real PostgreSQL CHECKs.                                            |
| Provider readiness / test connection  | ✓ | ✓ | ✓ | ✓ | Readiness tested; sandbox-hardcoded client is not exposed by a failing test (G-01).   |
| Payment intent creation               | ✓ | ✓ | ✓ | - | Good, including concurrent idempotency.                                              |
| MTN initiation                        | ✓ | ✓ | - | - | Sandbox-only; replay mismatch untested (G-07).                                       |
| MTN callback                          | ✓ | ✓ | - | - | Covers forged amount/currency and duplicate success; misses PENDING→SUCCESS and FAILED→SUCCESS (G-03). |
| MTN reconciliation                    | ✓ | - | - | - | Covers configured/not-configured, success, failure; no concurrency or exhaustion test (G-08). |
| Wallet credit atomicity               | - | - | - | - | **No test.** (G-02).                                                                 |
| Cross-tenant store update             | - | - | - | - | The lifecycle test uses a fake store; real store ordering untested (G-05).            |
| Web BFF payment allowlist             | - | - | - | ✓ | Allowlist test exists but does not include the payment routes; browser test misses them (G-06). |
| Usage settlement                      | ✓ | - | ✓ | - | Strong transaction/idempotency coverage; production gate tested.                     |
| Reversals                             | ✓ | - | ✓ | - | Good.                                                                                |
| Settlement reconciliation             | ✓ | - | ✓ | - | Good.                                                                                |
| Dispatch guard                        | ✓ | - | ✓ | - | Good.                                                                                |
| Tariffs                               | ✓ | ✓ | - | ✓ | Authorization and overlap tested; no DB constraint test (G-09).                      |
| Admin billing UI                      | - | - | - | ✓ | Good.                                                                                |
| Payment settings UI                   | - | - | - | ✓ | Present; the connection-test fixture still hardcodes `available: false` (G-16).      |
| Environment selection                 | - | - | - | - | **Vacuous:** `mtn-payment-lifecycle.spec.ts:371-387` only reads a fake store.        |

CI coverage:

- `.github/workflows/ci.yml` runs lint, typecheck, Prisma validation, unit
  tests, `npm run test:e2e` against disposable PostgreSQL/Redis, migration
  rehearsals and the production build.
- `.github/workflows/rbac-database-e2e.yml` runs the focused suites `billing`,
  `campaigns`, `campaign-execution-immutability` and `payment-intents` on
  disposable PostgreSQL.
- `payment-providers.e2e-spec.ts` and `billing-admin.e2e-spec.ts` are exercised
  by the main e2e job, not by the focused RBAC matrix.

The decisive missing test is not a new framework: it is a service-level test
that proves which environment and configuration the payment path uses. The
current "distinguishes Sandbox from Production environment" test asserts that a
dictionary contains one key and not another; it would pass with the production
defect intact.

---

## H. Recommended implementation sequence

The sequence keeps each change reviewable and puts the release blockers first.
No step below is authorized by this audit; each requires its own task and
approval.

1. **BILL-002 — Unify provider environment and activation (P0, BILL-G-01).**
   Resolve the active environment once, make readiness and execution share it,
   require `active`, and make `MtnMomoClient` environment-aware. Add a
   service-level environment test.
2. **BILL-003 — Make payment settlement atomic (P0, BILL-G-02).**
   One transaction for credit, status and event; idempotent conflict recovery.
3. **BILL-004 — Correct the callback state machine (P0, BILL-G-03).**
   Separate "verified" from "resolved", key evidence per notification or
   transition, allow terminal success to supersede a provisional failure, and
   test PENDING→SUCCESS and FAILED→SUCCESS.
4. **BILL-005 — Authenticate callbacks and scope updates (P1, BILL-G-04,
   BILL-G-05).** Provider signature/IP allowlist; organization-scoped updates;
   real-store tenant test.
5. **BILL-006 — Restore the customer payment journey (P1, BILL-G-06,
   BILL-G-07).** BFF allowlist, browser test, replay field comparison.
6. **BILL-007 — Harden reconciliation execution (P1, BILL-G-08, BILL-G-18).**
   Single-worker lease, conflict-safe attempts, metrics and alerts.
7. **BILL-008 — Schema constraints (P2, BILL-G-09, BILL-G-11).** Tariff checks
   and exclusion; intent status constraint. Reviewed migration only.
8. **BILL-009 — Lifecycle and operations (P2, BILL-G-12, BILL-G-13,
   BILL-G-14, BILL-G-15, BILL-G-17, BILL-G-20).** Expiry, top-up confirmation,
   cap semantics, settlement report, purpose guard, provider-reference lookup.
9. **BILL-010 — Documentation correction (P2, BILL-G-16).** README, ADR 0024
   and stale comments.
10. **BILL-011 — Commercial extensions (only after owner decisions):**
    subscriptions/plans, Airtel Money, fees.

Suggested release gate before any production collection:

- BILL-G-01, G-02, G-03 fixed and covered by failing-first tests.
- BILL-G-04 to G-08 fixed.
- A staging rehearsal against the MTN sandbox proves initiate → callback →
  credit → replay → reconcile with exactly one ledger entry.
- The owner confirms the production provider configuration state and authorizes
  activation in writing.

---

## I. Owner decisions required

These are commercial or policy decisions; the audit does not choose them.

| ID        | Decision                                                                                                   | Why it matters                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| BILL-D-01 | May sandbox and production provider environments both be configured in one deployment, and which one is authoritative for execution? | BILL-G-01 cannot be implemented correctly without this.                        |
| BILL-D-02 | Is MTN collection (and later Airtel) in scope for the pilot, or is billing read-only plus platform adjustments the intended pilot scope? | Determines whether BILL-002–007 are release blockers or post-pilot work.       |
| BILL-D-03 | What is the policy for pending top-up requests: manual confirmation, expiry, or both?                      | BILL-G-12/G-13.                                                                |
| BILL-D-04 | Is the spending cap an activation-estimate control or a hard ceiling enforced during dispatch/settlement?   | BILL-G-14.                                                                     |
| BILL-D-05 | Must the ledger track provider fees and settlement, or is gross customer credit sufficient for the pilot?   | BILL-G-15.                                                                     |
| BILL-D-06 | Are subscriptions/plans required, and if so, what is the commercial model?                                 | There is no implementation and no invented rule.                               |
| BILL-D-07 | Is UGX the only currency for the foreseeable roadmap?                                                      | BILL-G-10 and every hardcoded UGX check.                                       |
| BILL-D-08 | Which callback authentication mechanism does MTN support for this account (signature, IP allowlist, shared secret)? | BILL-G-04.                                                                     |
| BILL-D-09 | Who authorizes production provider configuration and activation, and what is the evidence requirement?      | Production state is unverified; activation is a financial control.             |

---

## J. Final acceptance report

### J.1 Branch, revision and files

- Branch: `infra-opt-002-capacity-protection`
- Revalidated SHA: `4003d93e80563b40794d6674b2c256a825a14bbe`
- Prior audited SHA: `8ca7ac673431d5eafbea3338e56d22015af83a14`
- Production build observed: `36c4b27b763afba872c342fb5412402ac1ddd60c`
- Files changed by this revalidation:
  - `docs/bill-001-billing-audit.md`
- Application, schema and migration files changed: none.

### J.2 Commands and verification

- Static inspection commands and file reads over the current checkout.
- Read-only production health/browser smoke checks against the deployed build;
  API, PostgreSQL and Redis reported healthy, while the voice provider reported
  `CONFIGURED_NOT_READY`.
- Hosted CI reruns passed production build, unit, E2E/security, billing-browser,
  auth-UI and role-switch browser checks. The audio browser rerun timed out
  during pinned browser dependency installation before scenarios.
- No local automated application tests were run. No provider API, callback,
  payment, wallet write, database migration or production change was performed.
- No Prisma schema or migration was modified.

### J.3 Findings

- 3 P0, 5 P1, 10 P2 and 2 P3 findings (BILL-G-01 to BILL-G-20).
- Strongest areas: append-only ledger, integer money, platform adjustments,
  usage settlement, reversals, dispatch reservations, credential encryption.
- Weakest areas: provider environment/activation consistency, payment credit
  atomicity, callback state machine, and the browser payment route.

### J.4 Blockers to billing enablement

1. BILL-G-01 — environment and activation not enforced end-to-end.
2. BILL-G-02 — non-atomic wallet credit.
3. BILL-G-03 — callback idempotency and terminal-state handling.
4. BILL-G-04 to BILL-G-08 — callback authentication, tenant update ordering,
   BFF allowlist, replay comparison, reconciliation execution.
5. Unverified production provider-configuration and migration state; owner
   authorization and evidence are required.

### J.5 Recommended status

**BLOCKED for production billing enablement.** The ledger foundation is
acceptable; payment collection is not. Production should not activate a payment
provider, and no MTN or Airtel credential should be activated, until BILL-G-01,
BILL-G-02 and BILL-G-03 are fixed and the P1 items are closed.

### J.6 What this audit deliberately did not do

- No billing redesign, financial feature, schema change, migration, balance
  change, payment, callback, campaign, production configuration change or
  production record change.
- No secret read, print or commit.
- No local application test run; verification is repository evidence plus hosted
  CI.
- No BILL-002 work.

### J.7 PR

Dedicated pull request: <https://github.com/Truevinecloud/TruevineVoice/pull/269>

---

## Appendix — primary evidence index

| Evidence                                                     | Location                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Billing models and enums                                     | `packages/database/prisma/schema.prisma` (`Organization.spendingCapMinor`, `BillingProfile`, `WalletEntry`, `TopUpRequest`, `VoiceTariff`, `PaymentIntent`, `PaymentAttempt`, `PaymentProviderEvent`, `PaymentProviderConfiguration`, usage quote/event/reversal/settlement models) |
| Ledger and top-up constraints/triggers                       | `packages/database/prisma/migrations/20261019160000_customer_billing_rbac_004/migration.sql` |
| Payment intent foundation                                    | `packages/database/prisma/migrations/20261107120000_payment_intent_foundation/migration.sql` |
| Provider configuration                                       | `packages/database/prisma/migrations/20261030120000_payment_provider_configuration/migration.sql` |
| Usage settlement W5-01                                       | `packages/database/prisma/migrations/20261123120000_usage_settlement_w5_01/migration.sql` |
| Tariffs and spending cap                                     | `packages/database/prisma/migrations/20261202000000_voice_tariffs_and_spending_cap/migration.sql` |
| Permission registry                                          | `packages/auth/src/permissions.ts`                                       |
| Customer billing API                                         | `apps/api/src/billing/billing.controller.ts`, `billing.service.ts`       |
| Platform billing API                                         | `apps/api/src/billing-admin/`                                            |
| MTN initiation / callback / reconciliation                   | `apps/api/src/payments/`                                                 |
| Payment provider service and client                          | `apps/api/src/payments/payment-providers.service.ts`, `mtn-momo.client.ts` |
| Usage settlement                                             | `packages/telephony/src/usage-settlement.ts`                             |
| Dispatch guard                                               | `apps/worker/src/reliability/dispatch-guard.service.ts`                  |
| Worker settlement gate                                       | `apps/worker/src/callbacks/callback-worker.module.ts:39-43`              |
| Web BFF allowlist                                            | `apps/web/src/app/api/[...path]/allowlist.ts`                            |
| Customer billing UI                                          | `apps/web/src/app/app/billing/`                                          |
| Admin billing UI                                             | `apps/admin/src/app/billing/`, `apps/admin/src/app/settings/payments/`   |
| Reviewed migration manifest                                  | `infrastructure/migrations-reviewed.json`                                |
| ADR 0012                                                     | `docs/adr/0012-customer-billing-ledger.md`                               |
| ADR 0024                                                     | `docs/adr/0024-payment-provider-credential-configuration.md`             |
| ADR 0025                                                     | `docs/adr/0025-platform-billing-wallet-adjustments.md`                    |
| Ledger runbook                                               | `docs/runbooks/ledger-reconciliation.md`                                 |
| Contract plan                                                | `docs/payments/mtn-airtel-verified-contract-plan.md`                     |
| Release configuration gates                                  | `docs/release/rc1-config-and-accounts.md`                                |
| CI                                                           | `.github/workflows/ci.yml`, `.github/workflows/rbac-database-e2e.yml`    |

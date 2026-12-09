# W6-05 live-acceptance corrections (D1–D9)

Follow-up to independent live QA of PR #240 (deployed `23fe7428…`), which
returned FAIL for full W6-05 acceptance. This document records the actual
root causes, the corrections in the follow-up PR, the D7 product decision
request, and the role-test preparation procedure. It does not modify code
history or production data.

## Defect resolution matrix

| ID | Severity | Root cause (verified) | Correction |
| --- | --- | --- | --- |
| D1 | High | `searchEligibleUsers` filtered on relation `platformRoleAssignment`, which does not exist on `User` — the back-relation is named `platformRole` (`schema.prisma:164`). Prisma threw a validation error on every search → HTTP 500. It passed CI typecheck through the Pick-based structural client type, and no test exercised the query against a real database. | Correct relation name (`platformRole: { is: null }`). DB-backed regression test in `sensitive-audit.e2e-spec.ts` exercises the actual store query (matching / nonmatching / existing-admin excluded / suspended excluded). |
| D1b | Medium | Grant form initialised state to `PLATFORM_ROLES[0]` = Platform Owner. | Role state starts empty with a disabled "Select a platform role" placeholder; Grant stays disabled until an eligible user **and** a role are chosen; selecting Platform Owner shows a prominent warning in the form and again in the confirmation dialog. |
| D2 | Medium | Effective permissions rendered as 15 raw identifiers. | Grouped presentation (Organization management, Operations, Billing and finance, Customer support, Technical administration, Audit and security, Administrator management, Payment configuration) with human title, description, Granted badge, and technical identifier behind an expandable "Technical identifier" detail. Presentation only — the server registry remains authoritative; unknown future codes fall back to their raw identifier under "Other permissions". |
| D3 | Medium | Suspension dialog was an inline block; labels/controls misaligned; textarea measured 189×92px. | Shared `ModalDialog` (see D5) with full-width textarea (min-height 6rem, rows=4), labelled fields, current→resulting status rows. |
| D4 | Low | Ops dialog showed raw reason codes while Platform Admins used labels. | Shared `reasonCodeLabel()` mapping applied in both dialogs (values submitted remain the technical codes). |
| D5 | Medium | Confirmation was `position: static` inline at page foot (1200×235px measured), below the fold; no focus management. | New shared `ModalDialog`: fixed overlay, responsive panel (`width:100%; max-width:40rem`, scrollable, compact padding ≤480px), focus moves in on open, Tab trapped, Escape cancels (unless busy), backdrop click cancels, focus returns to the initiating control. Applied to org suspend/reactivate, emergency stop, and platform role grant/revoke/disable/reactivate confirmations. Failed submissions keep the dialog open with the entered justification preserved. |
| D6 | Medium | API process never collected queue depth (worker-only, in-memory, never forwarded); dashboard read API `/metrics` → samples absent → "N/A" and WARNING severity from unknown-value evaluations. | API `ObservabilityService` now injects its existing BullMQ queue client and registers a collector over `collectQueueDepth` (read-only; same queue name the worker monitors). It emits the same unqualified sample names the worker emits — `queue.waiting/active/delayed/failed/oldestWaitingAgeMs/stalled/retried/totalRetryAttempts` — so every queue alert rule evaluates against real data (PR #243 added depth; PR #247 completed the full set after live verification showed the stalled/retry rules still unevaluated). Healthy empty queue → real zeroes (oldest-waiting normalized to 0 only when the read succeeded and waiting=0); failed read → degraded/undefined, never fabricated zeros. Dashboard cards show "Unavailable — queue could not be read" instead of a bare N/A when a sample is present but unreadable. No alert thresholds changed; WARNING clears only because real data now evaluates. Provider/payment wildcard samples remain API-unevaluated and belong to W6-02 / PR #195; they are not suppressed. |
| D7 | High (acceptance) | No plan/subscription model exists anywhere (see decision request below). Billing honestly states "Not modelled yet". | **Not implemented — product decision required.** Precise request below. All other defects corrected independently. |
| D8 | Low | Footnote claimed voice dispatch unsupported, predating campaign activation + worker execution pipeline. | Copy now distinguishes: customer activation/scheduling queues execution; worker dispatch is mode-gated (separate production authorization) and depends on provider readiness shown in Service health; emergency stop blocks future dispatch/re-activation but does not cancel already-placed provider calls; org suspension blocks member APIs immediately. No claim that live calling is operational in production. |
| D9 | Low | Generic `input` CSS (min-height 2.7rem, pale background) applied to the sole admin checkbox, rendering it as an oversized white square with no visible checked state. | Scoped checkbox reset in `globals.css`: appearance-none box with visible border, accent-filled checked state with ✓, disabled dimming, `:focus-visible` outline. Applies to the only admin checkbox (pilot org picker); verified no other checkbox usages exist in `apps/admin`. |

Preserved behaviours re-verified by existing + new tests: 401 unauthenticated,
403 CSRF, self-grant/self-suspension refusals, mandatory justification,
invalid reason codes, wallet idempotency/fractional-amount guards, final-owner
protection, customer/platform separation, audit immutability. The sensitive
rate limiter uses the existing Redis-backed limiter (fail-closed), so it is
consistent across instances/restarts by construction.

## D7 — Plan administration: precise decision request

**What exists today**

- No `Plan`/`Subscription` model, enum, or `organization.plan` column in
  `schema.prisma`; no plan endpoints or UI.
- Billing is PAYG: append-only wallet ledger (`WalletEntry`), top-up
  requests, per-organization `VoiceTariff` rows, and `OrganizationAudioQuota`
  storage limits. The billing overview explicitly returns
  `notAvailable: ['subscriptions', 'reconciliation', 'invoices']`, rendered
  as "Not modelled yet, so not shown: subscriptions, reconciliation, invoices."
- No ADR defines plan tiers, prices, entitlements or lifecycle. Concurrent
  billing work (open PRs #129/#131 release trains) contains no plan model.

**What W6-05 acceptance requires**

Audited plan assignment/change with dedicated permission, structured reason
+ justification, and immutable before/after evidence.

**Decisions required from the owner/product**

1. Are plans **named tiers** (e.g. Starter/Pro) or is PAYG the only plan?
   If tiers: exact catalogue (names, order) — recommend code-defined
   registry like permissions, not DB rows.
2. Entitlements per tier: which limits actually change (audio quota bytes/
   files, campaign limits, seats, tariff applicability)? Values must be
   specified; none are invented here.
3. Does a plan carry a price? (Recommendation: **no** — PAYG tariffs remain
   the only charging mechanism in the MVP; a plan is an entitlement bundle
   label, no recurring fees.)
4. Lifecycle: can a plan be deactivated (fallback to default/PAYG), and what
   happens to stored quotas on downgrade?
5. Permission: reuse `platform:billing:refund` or a new dedicated
   `platform:plans:manage` granted to Billing Admin + Owner? (Recommendation:
   new dedicated permission, least-privilege.)

**Minimum implementation once decided** (additive, one migration):
`organizations.plan_code` (nullable → PAYG/default) + code-defined plan
registry with entitlements; `POST /platform/billing/organizations/:id/plan`
under the dedicated permission with mandatory reason+justification,
transactional audit (`platform.billing.plan_changed`, before/after);
plan shown in Billing Admin + enforced where entitlements are consumed
(quota checks already read `OrganizationAudioQuota` — assignment would
upsert the tier's quota row in the same transaction); DB-backed tests.
Estimated: schema + registry + endpoint + UI section + tests, no charging
changes. Until decided, D7 stays **FAIL/BLOCKED by product decision**, not
silently passed.

## Role-test preparation (for independent live retesting)

Production currently has one assignment (the Owner). Do **not** create
production administrators without explicit owner approval for the named
accounts. When approved, provision through the existing secure workflows
(owner bootstrap is only for the first owner; additional admins via the
Platform Admins grant flow after D1, or the existing QA kit
(`docs/runbooks/qa-role-test-kit.md`) in isolated environments).

| Account (suggested) | Role | Verify |
| --- | --- | --- |
| qa-operations@… | OPERATIONS_ADMIN | Org list, suspend/reactivate **test org only**, emergency stop on test campaign; denied: wallet adjustment, role grants, payments config |
| qa-billing@… | BILLING_ADMIN | Wallets/payments/reconciliation read; adjustment on test org wallet with idempotency key; denied: org suspension, role grants |
| qa-support@… | SUPPORT_ADMIN | Customer/user lookup, scoped diagnostics; denied: suspension, wallet/tariff mutation (tariff read-only absence), grants |
| qa-technical@… | TECHNICAL_ADMIN | Technical pages + technical audit projection (no actor emails); denied: general audit, billing, grants |
| qa-auditor@… | AUDITOR | Audit trail + evidence detail, org metadata; denied: every mutation |
| qa-readonly-owner-check | (owner, existing) | Platform Admins, final-owner protection |

Test organization: one dedicated, clearly named test org with a test
campaign and zero-value wallet; never suspend/adjust the real org.

Safe operations per role are the negative/validation probes used in QA
(unauthenticated, missing CSRF, missing justification, bad reason) plus, for
the authorised role only, one suspend+reactivate cycle on the test org and
one small wallet adjustment on the test org — each only with explicit owner
approval for that instance.

Expected audit events: `platform.organization.suspended/reactivated`,
`platform.billing.wallet_adjusted`, `platform.admin.role_granted/revoked`,
`platform.admin.user_suspended/user_reactivated`, `platform.access.denied`
for each refused attempt.

Session revocation verification: as Owner, revoke/disable a test admin,
then confirm their next request is 403 (role) / 401 (disabled) without
re-login — `SessionGuard` re-reads role+status per request — then reactivate
and confirm access returns.

Cleanup: revoke test roles, disable test accounts, reactivate test org,
confirm assignments list returns to the single Owner row. Never record
passwords or tokens in GitHub, logs or reports.

## Verification

Hosted CI only (no local suites): lint, typecheck, Prisma validation, unit,
DB-backed E2E (incl. D1 search regression and D6 collector specs), production
build, role-switch and audio browser regressions. Post-deployment: the four
original D1 queries (`tru`, `truevine`, `platform-owner`, `zzzzzz`) must
return 200 (matches or empty), live health must report the exact deployed
SHA, and Operations queue cards must show real values or an explicit
"Unavailable" explanation — never silent N/A.

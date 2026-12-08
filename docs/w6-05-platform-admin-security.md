# W6-05 Platform Admin — roles and audited sensitive actions

Task: W6-05 (Week 6, Platform Admin, P0), dependent on W5-05 MVP Admin Console.
This document records the pre-existing implementation audit, the defects found
and fixed, the final permission matrix, sensitive-action audit coverage, and
the manual live-acceptance procedure. It does not by itself mark W6-05
complete: acceptance still requires the hosted CI evidence on the exact
release commit, production deployment of that commit, and independent manual
testing.

## Existing implementation discovered (W2-04 / W5-05 baseline)

- **Permission registry** (`packages/auth/src/permissions.ts`): disjoint
  organization and platform namespaces. Platform roles are `PLATFORM_OWNER`,
  `OPERATIONS_ADMIN`, `BILLING_ADMIN`, `SUPPORT_ADMIN`, `TECHNICAL_ADMIN`,
  `AUDITOR`. There is no separate "Super Admin" role identifier;
  `PLATFORM_OWNER` is the authoritative owner/super-admin role and already
  holds the entire platform catalog. No new identifiers were invented.
- **Guards**: `SessionGuard` re-reads user status and platform role from the
  database on every request, so revocation and suspension take effect
  immediately. `PlatformGuard` records authenticated denials
  (`platform.access.denied`) and fails closed on a missing permission.
  `OrganizationGuard` never grants tenant access from a platform role.
- **Platform-admin management** (`/platform/admin`): owner-only list/search,
  role grant and revoke, already transactional with identity-trail audit
  evidence (before/change/after, reason code, justification).
- **Billing admin**: organization/wallet/payment reads, reconciliation view,
  and manual wallet adjustment under `platform:billing:refund` with a
  required idempotency key, exact integer-minor arithmetic, append-only
  ledger entry, transactional audit in both trails, and a recorded denial
  for insufficient balance.
- **Operations**: organization/campaign lists, health/metrics, and audited
  campaign emergency stop under `platform:operations:write`.
- **Audit viewer** (`/auditor/audit`): filters by action, trail, outcome,
  actor, organization, target and UTC date range; cursor pagination; inline
  event detail with before/change/after evidence, reason, justification and
  explicit financial redaction for readers without `platform:billing:read`.
- **Immutability**: database triggers reject UPDATE/DELETE/TRUNCATE on both
  audit trails (migrations `..._identity_audit_events`,
  `..._sensitive_audit_integrity`); the sensitive-audit E2E suite proves
  rejection while historical rows are retained. This is application-access
  protection; a database superuser can still defeat DDL controls (ADR 0020).
- **Other sensitive surfaces already gated**: voice-tariff administration
  (platform billing read plus organization billing permission), payment
  provider configuration and voice-provider governance (owner only, CSRF,
  no credential values in responses or audit), support diagnostics
  (scoped, expiring support sessions).

## Gaps and defects found, and the W6-05 fixes

| # | Gap / defect | Fix |
| --- | --- | --- |
| 1 | `platform:tenant:suspend` was granted to Operations but **no route consumed it**: organizations could not be suspended/reactivated by any operator. | `POST /platform/operations/organizations/:id/suspend` and `.../reactivate` (`OperationsController`): session + sensitive-action rate limit + platform permission + CSRF; mandatory reason code + justification; authority re-read under row lock in the transaction (`authorizePlatformWrite`); status change and audit (`platform.organization.suspended` / `.reactivated`) commit together; repeats are idempotent no-ops with no second audit record. Dashboard Suspend/Reactivate controls with confirmation dialog and required justification. |
| 2 | No way to disable/reactivate an administrator account from the portal. | `POST /platform/admin/users/:userId/suspend` / `.../reactivate` (owner-only): transactional user-status change with identity-trail evidence (`platform.admin.user_suspended` / `.user_reactivated`); self-suspension refused; disabling the last active owner refused; repeats are no-ops. Portal Disable/Reactivate buttons with the existing confirmation dialog. Sessions stop working immediately because `SessionGuard` re-reads status per request; the unrevoked role assignment is retained for reactivation. |
| 3 | Role **grant overwrote an active assignment**: a sole `PLATFORM_OWNER` could be silently converted to another role (last-owner protection existed only in revoke), and same-role re-grants minted duplicate evidence. | Grant now refuses same-role duplicates (`platform_role_already_assigned`, 409) and refuses overwriting the final active owner (`last_platform_owner`, 409) inside the store transaction. Audited role *changes* between different roles remain possible (existing E2E contract). |
| 4 | Granting a role to oneself was not refused at the service boundary. | `self_role_change_not_allowed` (400) before any store call; the route remains owner-only, so this is defence in depth against future permission widening. |
| 5 | Justification was optional for platform role grant/revoke. | A non-empty justification (≤300 chars, sanitized by the shared audit contract) is now mandatory for grant, revoke, disable and reactivate. Portal labels it required and blocks confirmation without it. |
| 6 | No rate limiting on sensitive platform mutations. | `SensitiveActionRateLimitGuard` (30/min/operator, fail-closed Redis limiter) applied to role grant/revoke, administrator suspend/reactivate, organization suspend/reactivate and campaign emergency stop, ordered before the permission check so probing counts. |
| 7 | Effective permissions were not visible in the portal; the operating context returned only the role name. | `GET /platform/admin/me` now also returns the registry permissions for the role; the portal lists them as informational (server remains authoritative). |
| 8 | Administrator list had no search/filter. | Portal-side filter by email, role or status over the assignments list (`filterAssignments`). |
| 9 | QA permission matrix documented `platform:tenant:suspend` as having no consumer and contradicted itself on `platform:admin:manage`. | Matrix updated: suspend is consumed by `OperationsController`; the limitations paragraph now matches the implemented surfaces. |

Deliberately **not** changed:

- **Plan/subscription management**: there is no plan model and billing
  explicitly reports subscriptions as not available. Inventing a plan system
  is out of scope under AGENTS.md §4; recorded here as an unresolved product
  decision, not silently implemented.
- **`platform:technical:write`** remains reserved to `PLATFORM_OWNER` with no
  endpoint, per ADR 0015's read-only Technical Admin decision. Technical
  stays read-only; the assignment direction ("default to denial where
  unclear") supports preserving that approved boundary.
- **Wallet adjustment reason contract** (RBAC-013): a required free-text
  reason (3–500 chars) is recorded as the ledger description and audit
  `legacy.reason`, with server purpose code `wallet_adjustment`. The
  endpoint, idempotency and dual-trail audit already satisfy the financial
  controls; changing its contract was not required to meet W6-05 and would
  have broken the billing portal contract without a security gain.
- No schema migration: all W6-05 changes use existing columns
  (`organizations.suspended_at`, `users.status`) and the varchar audit-action
  vocabulary (ADR 0009/0020), so deployment needs no migration review entry.

## Final platform role and permission matrix

Authoritative source: `packages/auth/src/permissions.ts`
(`PLATFORM_ROLE_PERMISSIONS`). Customer organization roles are unchanged and
disjoint; no platform role grants a tenant role and vice versa.

| Permission | PLATFORM_OWNER | OPERATIONS_ADMIN | BILLING_ADMIN | SUPPORT_ADMIN | TECHNICAL_ADMIN | AUDITOR (read-only) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `platform:tenant:read` | ✓ | ✓ | | ✓ | | ✓ |
| `platform:tenant:suspend` | ✓ | ✓ | | | | |
| `platform:operations:read` | ✓ | ✓ | | | | ✓ |
| `platform:operations:write` | ✓ | ✓ | | | | |
| `platform:billing:read` | ✓ | | ✓ | | | |
| `platform:billing:refund` (wallet adjustment) | ✓ | | ✓ | | | |
| `platform:support:read` | ✓ | | | ✓ | | ✓ |
| `platform:support:diagnostics` | ✓ | | | ✓ | | |
| `platform:support:access` | ✓ | | | ✓ | | |
| `platform:technical:read` | ✓ | | | ✓ | ✓ | |
| `platform:technical:write` | ✓ | | | | | |
| `platform:audit:read` | ✓ | | | ✓ | ✓ (technical trail only) | ✓ |
| `platform:admin:manage` | ✓ | | | | | |
| `platform:payments:read` | ✓ | | | | | |
| `platform:payments:configure` | ✓ | | | | | |

Notes: `AUDITOR` is the read-only role; it holds only `:read` permissions in
this matrix (`platform:support:read` is identity/metadata lookup, not tenant
content). `TECHNICAL_ADMIN`'s `platform:audit:read` is restricted by
`PlatformGuard` to the technical projection (platform operations only, no
actor/customer identifiers) per ADR 0015. Role *names* shown in the portal
("Operations Admin", "Billing Admin", …) map 1:1 to these identifiers;
"Platform Owner" is the portal label for `PLATFORM_OWNER`.

## Sensitive-action audit coverage matrix

Every row writes its evidence inside the same PostgreSQL transaction as the
mutation (failure rolls both back); guard denials are recorded after
rollback via the existing denial trails.

| Sensitive action | Permission | Reason contract | Audit action(s) | Trail |
| --- | --- | --- | --- | --- |
| Wallet adjustment (credit/debit) | `platform:billing:refund` | Required text reason + idempotency key | `platform.billing.wallet_adjusted` (SUCCESS + DENIED) | security + identity |
| Organization suspend / reactivate | `platform:tenant:suspend` | Required reason code + justification | `platform.organization.suspended` / `.reactivated` | security (PLATFORM) |
| Campaign emergency stop | `platform:operations:write` | Allowlisted reason code (+ optional justification) | `platform.campaign.emergency_stopped` | security (PLATFORM) |
| Platform role grant / role change | `platform:admin:manage` | Required reason code + justification | `platform.admin.role_granted` | identity |
| Platform role revoke | `platform:admin:manage` | Required reason code + justification | `platform.admin.role_revoked` | identity |
| Administrator disable / reactivate | `platform:admin:manage` | Required reason code + justification | `platform.admin.user_suspended` / `.user_reactivated` | identity |
| Payment-provider configure / activate | `platform:payments:configure` | Confirmed action, credential-free evidence | `platform.payment_provider.*` | identity/security |
| Voice-provider configure / activate / rotate | `platform:technical:write` (owner) | Confirmed action, credential-free evidence | `platform.voice_provider.*` | identity |
| Voice tariff create / status | platform billing read + org `billing:update` | Server-validated amounts/status | `organization.tariff.*` | security |
| Support diagnostics access | `platform:support:access` + scoped session | Allowlisted reason codes, 15-min expiry | `platform.support.access_*` | identity/security |

Denied attempts: `PlatformGuard` records `platform.access.denied` for
authenticated permission failures; fresh-authority failures inside mutation
transactions record `authorization.denied` after rollback
(`mutationRefused`); insufficient-balance wallet adjustments record a DENIED
`platform.billing.wallet_adjusted`. Schema-level failures that prevent any
audit write (for example a probe against a non-existent organization id)
still refuse the mutation and log the audit outage to stderr — the refusal
is never masked.

Audit records contain target type/id, before/change/after, reason code,
justification, actor, UTC timestamp and server request id. Credential-shaped
metadata keys are rejected at write time and projections are allowlisted at
read time. Money values are redacted for audit readers without
`platform:billing:read`.

## Verification evidence (hosted only)

No local automated suites were run for this change, per assignment. Hosted
coverage added/updated:

- `apps/api/test/w6-05-platform-admin.http.spec.ts` — role matrix over HTTP
  for suspension and platform-admin mutations: unauthenticated 401, wrong
  roles 403 with zero store calls and a recorded denial, CSRF 403, missing
  justification / invalid reason 400, unknown organization 404, duplicate
  grant 409, self-grant/self-suspension 400, last-owner disable 409,
  idempotent repeats.
- `apps/api/src/operations/operations.service.spec.ts`,
  `apps/api/src/platform-admin/platform-admin.service.spec.ts` — service
  contracts for the new endpoints (reason validation, sentinel mapping,
  effective permissions).
- `apps/api/src/auth/sensitive-action-rate-limit.guard.spec.ts` — bucket
  key, 429 refusal, fail-closed behaviour.
- `apps/api/test/sensitive-audit.e2e-spec.ts` (disposable PostgreSQL) —
  suspension/reactivation commit + rollback on injected audit failure,
  idempotency counts, fresh-authority refusal after revocation; administrator
  disable/reactivate evidence, same-role duplicate refusal, self and
  last-owner refusals; existing UPDATE/DELETE/TRUNCATE immutability proof.
- `apps/api/test/route-guards.spec.ts` — every new mutation declares
  Session + Platform + CSRF guards and a permission the auditor lacks
  (exercised automatically over all platform controllers).
- Admin UI specs: `platform-admin-ui.spec.tsx` (confirmation labels,
  `filterAssignments`), `proxy.spec.ts` (only the reviewed new BFF routes
  forward), operations dashboard filters unchanged.

## Manual live acceptance procedure

Use only the approved test organization and test administrator accounts;
never run wallet, suspension or role changes against real customer data.
Credentials are provisioned out-of-band and never recorded here.

1. Sign in to the admin portal as each role in turn
   (Owner, Operations, Billing, Support, Technical, Auditor) and confirm the
   sidebar shows only that role's sections; direct-URL visits to other
   sections show the access-denied state.
2. As Owner, open **Platform Admins**: confirm the effective-permissions
   list, filter the assignments table, grant a role to a test user *without*
   a justification (must be refused), then with reason + justification
   (confirmation dialog shows user/role/reason before submitting).
3. Repeat the same grant (must be refused as already assigned); revoke the
   test user's role; attempt to revoke/disable the final Owner (must be
   refused/protected).
4. As Operations, open **Operations**: suspend the approved test
   organization (dialog shows organization and intended change; empty
   justification is blocked), confirm members of that organization are
   denied, then reactivate it.
5. As Billing, confirm the Billing section loads and wallet adjustment
   requires a reason and a fresh idempotency key per attempt; as Support or
   Technical, confirm suspension and wallet controls are absent and direct
   API calls return 403.
6. As Owner, disable a test administrator account, confirm their next
   request is rejected, then reactivate and confirm access returns.
7. As Auditor, open **Audit**: filter by the new action names
   (`platform.organization.suspended`, `platform.admin.user_suspended`),
   expand an event and verify actor, target, before/after, reason code and
   justification; confirm outcome/date/organization filters and pagination.
8. Call a protected admin API directly without a session (401) and with a
   low-privilege session (403); confirm no stack traces or secrets leak.

## Rollback

No migration is introduced, so rollback is code-only: redeploy the previous
verified release SHA through the existing protected deployment workflow
(`npm run deploy:rollback` path in the production runbook). Audit rows
written by W6-05 actions remain valid history under the previous build (the
action vocabulary is additive varchar). Organization suspensions applied
before rollback persist as data (`suspended_at`) and can be cleared by
reactivation on the rolled-back build only if that build has the endpoint —
otherwise clear through the same audited path after re-deploying a fixed
build; never edit the column by hand (AGENTS.md §15).

## Deferred / owner decisions

- Plan/subscription administration has no underlying model; requires a
  product decision and its own task.
- Wallet adjustment keeps its RBAC-013 reason contract (see above);
  unifying it onto reason-code + justification is a possible follow-up.
- Production deployment and live acceptance are separate gated steps; this
  document's matrix is the acceptance checklist, not evidence of completion.

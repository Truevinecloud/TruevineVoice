# W7-03 RBAC + Tenant Isolation Security Verification

## Status

- Task: W7-03 RBAC + tenant isolation penetration tests
- Branch/worktree: `security/w7-03-rbac-tenant-isolation` (from `origin/main` @ `a93330b82dca8672b1fa75006a02711d09217781`)
- Date: 2026-12-09
- Result: **NO-GO (release blocked pending hosted CI + coordinated deployment + live acceptance)**

This document records the code-level security discovery, existing controls, automated regression coverage added/identified for W7-03, and the blockers that prevent a production sign-off from this workspace alone.

## Scope (authorized)

- RBAC and tenant isolation for customer and platform roles.
- Cross-organization access attempts (IDOR / broken object-level authorization).
- Customer-to-platform administration separation.
- Privilege escalation, session/revocation behavior, financial/campaign/audio tenant isolation.
- Audit evidence for denied sensitive actions.

Out of scope / not performed (policy + environment constraints):

- No local automated application test suites were run (task constraint).
- No production penetration testing, scanning, brute force, or DoS.
- No real calls/SMS, no real payments, no production data mutation.
- No push/merge/deploy performed (AGENTS: do not commit/push unless explicitly asked; owner authorization required for deploy/live acceptance).
- No credentials requested or handled.

## Dependency: W6-05

W6-05 was deployed via PR #240 but has known independent QA failures listed in the task (eligible admin search 500, missing plan admin, unsafe default Platform Owner selection, 5 non-owner roles not independently tested, role assignment/revocation not independently tested, suspension/reactivation not independently tested, session behavior after revocation not independently tested). W7-03 does **not** mark W6-05 complete. Final W7-03 production acceptance must use the corrected W6-05 baseline.

## Architecture discovery (authoritative implementation)

### Permission registry (single source of truth)
- `packages/auth/src/permissions.ts`
  - Disjoint namespaces: `ORGANIZATION_PERMISSIONS` / `OrganizationPermission` vs `PLATFORM_PERMISSIONS` / `PlatformPermission` (no overlap; structural separation).
  - Organization roles: `OWNER`, `ADMIN`, `CAMPAIGN_MANAGER`, `BILLING`, `VIEWER` with explicit literal permission maps (`ORGANIZATION_ROLE_PERMISSIONS`).
  - Platform roles: `PLATFORM_OWNER`, `OPERATIONS_ADMIN`, `BILLING_ADMIN`, `SUPPORT_ADMIN`, `TECHNICAL_ADMIN`, `AUDITOR` with explicit literal maps (`PLATFORM_ROLE_PERMISSIONS`).
  - Custom-role delegable permissions are an explicit allowlist (`CUSTOM_ROLE_DELEGABLE_PERMISSIONS`); sensitive permissions (ownership transfer, member management, billing, wallet, campaign launch/pause/resume/cancel, org settings update) are excluded.
  - Delegation rule (`canDelegate`) enforces subset + strictly downward (prevents self-escalation / peer-owner creation).
  - Mutating permissions derived (`MUTATING_ORGANIZATION_PERMISSIONS`).

### Guards (server-side enforcement)
- `apps/api/src/auth/session.guard.ts` (`SessionGuard`)
  - Resolves session cookie -> principal; fails closed (missing/unknown/expired/revoked/suspended => 401).
  - Reads platform role on every request (revocation takes effect immediately; not cached in session).
  - Enforces terms acceptance when required.
  - Restricts `x-support-access-token` to the explicit read-only support diagnostics route and the explicit terminate route; denies otherwise and audits.
  - Touches session best-effort.
- `apps/api/src/auth/organization.guard.ts` (`OrganizationGuard`)
  - Order: read org id from path only -> load membership in that org -> refuse if no membership -> refuse if org missing/suspended -> refuse if terms not accepted (when required) -> refuse if role lacks permission -> bind `ORGANIZATION_CONTEXT`.
  - Uses 403 (not 404) to avoid tenant existence oracle; same denial for unknown/not-yours.
  - Records denied authorization attempts to append-only audit store (best-effort, never masks 403).
  - Platform guard (`PlatformGuard`) enforces platform permission; refuses when no platform role or insufficient permission. Blocks TECHNICAL_ADMIN from using general/audit endpoints outside `platform/technical` for `platform:audit:read` (privacy projection).
- `apps/api/src/auth/permission.decorators.ts` / `principal.ts` provide permission metadata and typed principal/context.

### Tenant data access / DB
- PostgreSQL is system of record (Prisma). Tenant-owned rows carry `organizationId`; stores/services use org-scoped queries.
- RLS/tenant isolation hardening and sensitive-audit integrity exist as migrations (see `packages/database/prisma/migrations/*` including call persistence, sensitive audit integrity, tenant isolation related). `infrastructure/scripts/run-security-tests.mjs` rehearses migrations and runs e2e against disposable DB.
- Auth/RBAC stores: `apps/api/src/auth/prisma-auth.store.ts`, `prisma-organization.store.ts`, `prisma-platform-role.store.ts`.

### CSRF / rate limiting / audit
- `CsrfGuard` applied on state-changing routes (e.g. platform admin role grant/revoke uses `SessionGuard, PlatformGuard, CsrfGuard`).
- Sensitive-action audit registry and append-only audit store (`apps/api/src/audit/*`, `packages/database/prisma/migrations/*sensitive_audit*`).
- Security rate limiting and sensitive-audit e2e exist (`apps/api/test/security-remediation.e2e-spec.ts`, `sensitive-audit.e2e-spec.ts`).

## Existing automated security coverage (reused)

- `apps/api/test/tenant-isolation.e2e-spec.ts` (RBAC-012) - real AppModule + real PostgreSQL + disposable DB guard. Covers cross-tenant concealment/denial, forged body/query ids, idempotency scope, contact/group/import/audio isolation, analytics/export scoping, operations metrics/credential isolation, payment intent replay after revocation, callback/worker payload rejection fail-closed, no side effects, platform emergency stop mismatch rejection, revocation persistence boundary, role downgrade top-up replay denial.
- `apps/api/test/authorization.e2e-spec.ts` - real HTTP stack + real PostgreSQL; authz refusals.
- `apps/api/test/authorization.guard.spec.ts` - guard unit behavior.
- `apps/api/test/security-remediation.e2e-spec.ts` - security remediation regressions.
- `apps/api/test/sensitive-audit.e2e-spec.ts` - sensitive audit behavior.
- `apps/api/test/platform-owner-bootstrap.e2e-spec.ts` and related bootstrap tests.
- `packages/auth/src/permissions.spec.ts` / `effective-organization-permissions.spec.ts` - registry invariants.
- CI/workflows: `.github/workflows/ci.yml` (lint/typecheck/unit/e2e), `.github/workflows/rbac-database-e2e.yml` (isolated disposable DB e2e matrix), `role-switch-browser.yml`, `audio-browser.yml`.

## Gaps identified / work added in this change

1. **Explicit role-matrix regression spec (added):** `apps/api/test/rbac-role-matrix.security.e2e-spec.ts` - data-driven checks that:
   - every customer role (OWNER/ADMIN/CAMPAIGN_MANAGER/BILLING/VIEWER) is denied access to sampled platform-admin endpoints (customer-to-platform separation);
   - platform roles without org membership cannot access customer org resources;
   - cross-tenant access is denied for each customer role (IDOR/BOLA guard);
   - platform role boundaries are enforced (only PLATFORM_OWNER has `platform:admin:manage`; non-owner platform roles denied on admin role management; billing/support/technical/auditor/ops cannot perform unauthorized admin actions).
   - confirms no mutation/side effect on denied cross-tenant attempts (state snapshot).
2. **CI security gate workflow (added):** `.github/workflows/rbac-tenant-isolation-security.yml` - named "RBAC and Tenant Isolation Security"; runs security-relevant e2e suites (tenant-isolation, authorization, security-remediation, sensitive-audit, rbac-role-matrix.security) against disposable Postgres/Redis with disposable DB guard env vars. Intended as the required gate.
3. **Security documentation (added):** this document and the permission-matrix/results/runbook docs under `docs/security/`.

## Known limitations / blockers (honest)

- **Not run locally:** no automated application test suites executed locally (task constraint). Typecheck/lint/build not executed here either to avoid unintended side effects / environment drift; they must be confirmed in hosted CI.
- **No push/merge/deploy/live acceptance performed:** requires explicit owner instruction/authorization and protected CI/CD workflow.
- **W6-05 unresolved QA findings** (per task) block final acceptance until corrected and verified.
- **Production manual acceptance not performed:** requires approved test accounts/orgs, private owner credential entry, coordinated window, and post-deploy verification.
- The new spec must be validated by hosted CI; if it reveals an environment-specific issue, fix forward in the same branch.

## Release decision

**NO-GO** for production sign-off from this workspace. Engineering artifacts were prepared; release remains blocked on: hosted CI green (including the new security gate), W6-05 correction acceptance, authorized merge/deploy via protected workflow, and independent live manual acceptance evidence.

## Evidence (this workspace)

- Discovery based on source at `a93330b82dca8672b1fa75006a02711d09217781` (origin/main) and local workspace inspection.
- Files created/modified listed in the final report.
- No test commands executed locally.

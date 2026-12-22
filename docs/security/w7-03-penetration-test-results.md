# W7-03 Penetration Test Results (code-level + automated regression mapping)

## Test posture

- Authorized scope: code review + automated regression design in disposable environments.
- No uncontrolled production scanning, brute force, DoS, or real-customer data access.
- No local automated test execution performed in this workspace (task constraint). Hosted CI is the execution authority.

## Coverage map (requirement -> evidence)

| Requirement | Evidence (existing/added) | Status |
|---|---|---|
| 5 customer roles verified | `permissions.spec.ts` matrix invariants; `tenant-isolation.e2e-spec.ts` multi-role fixtures (OWNER/ADMIN/VIEWER/BILLING/CAMPAIGN_MANAGER contexts); `rbac-role-matrix.security.e2e-spec.ts` (added) explicit customer-role x platform-endpoint denies | Covered by code+tests; **hosted CI execution pending** |
| 6 platform roles verified | `permissions.spec.ts`; `tenant-isolation.e2e-spec.ts` platform-owner access checks; `platform-owner-bootstrap.e2e-spec.ts`; `rbac-role-matrix.security.e2e-spec.ts` (added) platform role boundary checks | Covered by code+tests; **hosted CI execution pending** |
| Custom role escalation blocked | `permissions.spec.ts` (delegable allowlist, canDelegate); `custom-role.service.spec.ts`; API custom-role routes enforce allowlist | Covered by existing tests; **hosted CI pending** |
| Cross-org access denied (IDOR/BOLA) | `tenant-isolation.e2e-spec.ts` (org/campaign/wallet/contact/group/import/audio/analytics/export/payment/callback mismatches, nested IDs, pagination/search) | Covered; **hosted CI pending** |
| Prohibited actions denied | Guard specs + tenant-isolation + authorization e2e + rbac-role-matrix.security (added) | Covered; **hosted CI pending** |
| Customer cannot reach platform admin | `OrganizationGuard`/`PlatformGuard` separation; `rbac-role-matrix.security.e2e-spec.ts` (added) asserts customer OWNER/ADMIN/CAMPAIGN_MANAGER/BILLING/VIEWER receive 401/403 on platform admin endpoints with no side effect | Covered; **hosted CI pending** |
| Session revocation / role change / suspension | `session.guard.ts` reads platform role per request; `tenant-isolation.e2e-spec.ts` revocation/downgrade/replay cases; `security-remediation.e2e-spec.ts` | Covered; **live revocation acceptance pending (W6-05 dependency)** |
| Financial tenant isolation | `tenant-isolation.e2e-spec.ts` wallet/top-up/payment isolation, idempotency scope, no side effects | Covered; **hosted CI pending** |
| Campaign/worker tenant isolation | `tenant-isolation.e2e-spec.ts` campaign mismatch, callback forged payload fail-closed, no side effects | Covered; **hosted CI pending** |
| Audio tenant isolation | `tenant-isolation.e2e-spec.ts` audio read/range auth before bytes, cross-tenant concealment | Covered; **hosted CI pending** |
| Audit evidence for denials | `organization.guard.ts` records `authorization.denied`; `sensitive-audit.e2e-spec.ts`; audit store specs | Covered; **hosted CI pending** |
| CSRF on state-changing requests | `CsrfGuard` on mutations; `security-remediation.e2e-spec.ts` / auth tests | Covered; **hosted CI pending** |

## Findings (this pass)

No new exploitable cross-tenant or privilege-escalation vulnerability was confirmed by code inspection during this pass. The primary risks are **process/release risks**, not confirmed code bypasses:

| ID | Severity | Finding | Status |
|---|---|---|---|
| W7-03-F1 | P1 (release/process) | W6-05 has unresolved independent QA failures (admin search 500, missing plan admin, unsafe default owner selection, untested role assignment/revocation/suspension/session revocation). Final W7-03 acceptance depends on corrected baseline. | Open (external dependency) |
| W7-03-F2 | P1 (release/process) | New security regression spec/workflow added but not executed in hosted CI from this workspace; no push/merge/deploy performed. | Open (blocked on owner/CI) |
| W7-03-F3 | P2 (assurance) | Some task-listed surfaces (plan administration, specific tariff admin routes, some report/export endpoints) require confirmation against the exact deployed route set during hosted/live acceptance; existing tests cover core surfaces but not every named UI action. | Open (verify in CI/live acceptance) |

Any confirmed cross-tenant vulnerability discovered during hosted/live acceptance must be treated as P0 release blocker per task.

## Denied-case verification rule (for all deny tests)

Each deny case must assert: (1) request rejected (401/403/404 as appropriate); (2) protected data not returned; (3) no unauthorized mutation; (4) no unauthorized background job; (5) no unauthorized financial effect; (6) required audit evidence where applicable.

## Production manual penetration testing

Not performed. Requires explicit owner authorization, approved synthetic test accounts/orgs, private credential entry, rate-limited non-destructive execution, and coordinated window after corrected W6-05 baseline is deployed.

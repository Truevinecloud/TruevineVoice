# W7-03 Live Security Acceptance Runbook

## Purpose

Controlled, non-destructive manual security acceptance for W7-03 after the corrected W6-05 baseline is deployed via protected CI/CD.

## Preconditions (all required)

- W6-05 corrected and deployed; its known QA failures resolved.
- Hosted CI green on the candidate SHA, including "RBAC and Tenant Isolation Security" workflow.
- Exact deployed SHA identified.
- Owner-approved synthetic test accounts and two isolated test organizations exist (or owner authorizes creation). No real customer data.
- Owner enters credentials privately (never in chat/logs).
- Change window coordinated; no concurrent destructive operations.

## Safety rules

- Rate-limited, targeted checks only. No scanning/brute force/DoS.
- No real calls/SMS, no real payments, no unauthorized financial mutations.
- No production DB edits. No destructive actions.
- If unexpected cross-tenant disclosure occurs: STOP affected test, preserve minimal sanitized evidence, notify owner privately, coordinate containment/correction. Treat as P0 release blocker.

## Accounts / fixtures (synthetic)

- Org A: OWNER, ADMIN, CAMPAIGN_MANAGER, BILLING, VIEWER, custom-role user.
- Org B: equivalent set.
- User with membership in both orgs (different roles).
- User with no org membership.
- Revoked member, suspended user, suspended org (as approved).
- Platform admins: PLATFORM_OWNER, OPERATIONS_ADMIN, BILLING_ADMIN, SUPPORT_ADMIN, TECHNICAL_ADMIN, AUDITOR.
- Synthetic resources in both orgs: contacts, groups, audio, draft campaign, wallet/report fixtures.

## Manual checks

1. **Deploy/health**: confirm deployed SHA, /health, DB/Redis connectivity, API/web/admin/worker availability.
2. **Customer role matrix**: for each role, confirm permitted actions succeed and prohibited actions are denied (backend enforced; UI hiding not sufficient). Cover org/members/invitations/ownership transfer/contacts/groups/audio/campaigns/reports/wallet/billing as applicable.
3. **Platform role matrix**: for each of 6 roles, confirm allowed actions and denied actions per permission matrix (admin management, billing/refund, operations, support diagnostics, technical read-only, audit read-only).
4. **Customer-to-platform separation**: as customer OWNER and ADMIN, attempt platform admin pages/URLs/BFF/direct API endpoints; expect 401/403 (not data). Confirm unauthenticated -> 401, authenticated unauthorized -> 403.
5. **Cross-tenant isolation**: using Org A actor, attempt read/write/delete on Org B resource IDs (campaign/contact/group/audio/wallet/payment/invitation/report/export). Expect denial and no mutation. Repeat both directions. Test mismatched org/resource IDs.
6. **Privilege escalation**: attempt role self-assignment, custom role with non-delegable permission, delegation beyond scope, owner transfer by non-owner, manipulated body org IDs.
7. **Session/lifecycle**: revoke membership/role and confirm active session loses prohibited access per policy; verify suspended org/user blocked; verify logout invalidates session; verify CSRF required on mutations.
8. **Financial isolation**: confirm no cross-tenant wallet/payment access; no unauthorized adjustment/refund; no real payment initiated.
9. **Campaign/audio isolation**: confirm cannot attach/access other org audio/contact/group/campaign; no real calls/SMS.
10. **Audit evidence**: confirm denied sensitive actions produce audit records with actor/scope/action/target/outcome/reason/timestamp/correlation; no secrets in metadata; unauthorized roles cannot modify/delete audit.

## Evidence to capture

- Deployed SHA, workflow URL, health output.
- Per-role PASS/FAIL matrix with request/response summary (sanitized).
- Screenshots (sanitized) for key deny/allow cases.
- Audit record samples (sanitized).
- Any finding with severity/root cause/correction.

## Sign-off

W7-03 passes only when all mandatory checks pass, W6-05 dependency satisfied, no unresolved P0/P1 security finding, and evidence recorded.

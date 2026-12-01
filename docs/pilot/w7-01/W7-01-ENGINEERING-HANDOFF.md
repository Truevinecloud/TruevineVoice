# W7-01 Engineering Handoff — Live Manual Acceptance Pending

**Date:** 2026-12-01  
**Status:** IN PROGRESS  
**Deployed release:** `f3ea8a6a20abf9a253df55227a9d0aa83a10197d`  
**Production deployment:** https://github.com/Truevinecloud/TruevineVoice/actions/runs/46583743901  
**Platform Admin:** https://admin.voice.truevinecloud.online/admin  
**Production API health:** https://voice.truevinecloud.online/health  

---

## Engineering completion status

- W6-02 observability implementation: **MERGED & DEPLOYED**
- W7-01 blocking defects (DEF‑001, DEF‑002): **CORRECTED & DEPLOYED**
- PR #165 (admin proxy + auth state): **INCLUDED** in deployed release (ancestor `a31501f`)
- PR #183 (BullMQ typing): **INCLUDED** in deployed release
- Hosted CI: **PASS** (run `46582538719`)
- Production deployment: **SUCCESS**

---

## Corrected acceptance evidence

| Claim | Correction |
|---|---|
| Admin HTTP 200 | Confirms **application availability only**, not worker health. |
| HTTP 401 on metrics | Confirms **unauthenticated endpoint accessibility**, not successful authenticated metrics retrieval. |
| DEF‑001 | Proxy routing verified; **authenticated functionality remains to be verified**. |
| DEF‑002 | Unauthenticated state correct; **authenticated browser verification pending**. |
| Redis deduplication | Requires **isolated concurrency test evidence**. |
| Recovery notifications | Requires **controlled test evidence**. |
| Tenant isolation | Requires **separate authorized tenant identities**. |
| Customer functionality | Requires **appropriate customer accounts and permissions**. |
| Pilot onboarding | **Has not commenced**. |

---

## Outstanding W6‑02 acceptance requirements

1. Authenticated operations dashboard.  
2. Actual resource metrics retrieval.  
3. Actual worker health.  
4. Queue monitoring.  
5. Structured logging.  
6. Alert rule evaluation.  
7. Distributed Redis deduplication (six concurrency tests).  
8. Recovery notification behavior.  
9. Applicable authoritative specification requirements.  

**Existing hosted test evidence:** CI run `46582538719` (Lint, Typecheck, Production build, Unit tests, End‑to‑end tests).  
**Redis concurrency tests:** Not yet executed in production; require isolated namespace and production Redis endpoint protection.

---

## Outstanding W7‑01 manual acceptance tests (17 items)

1. Platform Owner authentication.  
2. Authentication state correction.  
3. Platform Admin dashboard.  
4. Organization management.  
5. User invitations and activation.  
6. Customer roles and permissions.  
7. Tenant isolation.  
8. Contact management.  
9. Consent and suppression.  
10. Audio library.  
11. Campaign creation and validation.  
12. Wallet and billing.  
13. Reporting and exports.  
14. Support logging.  
15. Resource and operations monitoring.  
16. Pilot onboarding readiness.  
17. Actual onboarding of required pilot organizations.  

**Pilot readiness ≠ actual pilot participation.**  
No pilot organizations have been onboarded.

---

## Required test accounts and roles (without credentials)

- Platform Owner (full admin access)  
- Organization Administrator (org‑scoped)  
- Customer User (read‑only, customer‑facing)  
- QA Test Account (disposable, for verification)  

Credentials are stored in the authorized secrets manager and are **not** included in this document.

---

## Instructions for another developer to resume testing

1. Clone `https://github.com/Truevinecloud/TruevineVoice`.  
2. Check out `main` at `f3ea8a6a…`.  
3. Read `docs/pilot/w7-01/pilot-manual-acceptance-test-plan.md` and `pilot-readiness-assessment.md`.  
4. Authenticate as Platform Owner via the production admin URL.  
5. Execute the 17‑point checklist above, recording results in `pilot-acceptance-register.md`.  
6. Verify W6‑02 observability features via the admin dashboard.  
7. Do **not** create real organizations, initiate calls, or modify production data without Owner approval.

---

## Official workplan status

| Task | Status |
|---|---|
| W6‑02 | **IN PROGRESS** (engineering complete, authenticated verification pending) |
| W7‑01 | **IN PROGRESS** (blocking defects resolved, manual acceptance pending) |

---

## Exact next action required from the Project Owner

1. Authenticate in the live Platform Admin application.  
2. Perform the 17‑point W7‑01 manual acceptance checklist.  
3. Verify DEF‑002 (sign‑in form disappears, metrics display).  
4. Confirm W6‑02 observability features (queue monitoring, alert tracking, Redis deduplication).  
5. Approve pilot organization onboarding only after all acceptance criteria are satisfied.  

**No additional engineering is authorized unless a genuine defect is discovered and separately assigned.**  
**Do not trigger another production deployment for documentation changes.**
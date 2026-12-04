# W7-03 Security Acceptance — Authorized Live Manual Procedure

**Classification:** Internal — Authorized Security Personnel Only  
**Version:** 1.0  
**Date:** 2026-12-04  
**Prerequisites:** W7-03 automated CI green; authorized test accounts provisioned via `qa:provision`

---

## 1. Scope & Authority

This procedure covers **live manual acceptance** of the W7-03 security controls across all five route-by-role matrix gaps. It requires:

- **Approved accounts** (provisioned via `npm run qa:provision`)
- **Staging environment** matching production configuration
- **Two authorized operators** (one Platform Owner, one Customer Owner)
- **Separate browser profiles** or incognito windows per role
- **Explicit owner approval** before any billable operation

**No production test accounts. No intrusive production tests without separate approval.**

---

## 2. Test Accounts (Provisioned via `npm run qa:provision`)

| Scope | Role | Email | Purpose |
|-------|------|-------|---------|
| organization | OWNER | qa-owner@example.invalid | Full customer org access |
| organization | ADMIN | qa-admin@example.invalid | Customer admin access |
| organization | CAMPAIGN_MANAGER | qa-campaign-manager@example.invalid | Campaign operations |
| organization | BILLING | qa-billing@example.invalid | Financial operations |
| organization | VIEWER | qa-viewer@example.invalid | Read-only access |
| platform | PLATFORM_OWNER | qa-platform-owner@example.invalid | Full platform access |
| platform | OPERATIONS_ADMIN | qa-operations-admin@example.invalid | Platform operations |
| platform | BILLING_ADMIN | qa-billing-admin@example.invalid | Platform billing |
| platform | TECHNICAL_ADMIN | qa-technical-admin@example.invalid | Technical read-only |
| platform | SUPPORT_ADMIN | qa-support-admin@example.invalid | Support access |

**Activation:** Each account receives a password-reset email with a one-time link. Activations must be completed before testing.

---

## 3. Environment Setup

| Component | Requirement |
|-----------|-------------|
| **Staging URL** | `https://staging.truevinevoice.app` (or loopback `https://localhost` for isolated runs) |
| **Database** | Disposable PostgreSQL matching production schema |
| **Redis** | Disposable instance |
| **Browser** | Chrome/Chromium latest + WebKit (mobile) |
| **Cookies** | `tv_session` (HTTP-only), `tv_csrf` (readable) |

---

## 4. Gap 1 — Audio Streaming Authorization

| Step | Role | Action | Expected |
|------|------|--------|----------|
| 1.1 | OWNER (org-a) | Open `/app/audio?organization=org-a`, play asset | 200, audio plays |
| 1.2 | OWNER (org-a) | Seek with `Range: bytes=0-100` | 206 Partial Content |
| 1.3 | OWNER (org-a) | Request `Range: bytes=9999999-` | 416 Range Not Satisfiable |
| 1.4 | VIEWER (org-a) | Open `/app/audio?organization=org-a` | 403 Forbidden |
| 1.5 | OWNER (org-b) | Request `/organizations/org-a/audio-assets/asset-id/content` | 404 Not Found (concealed) |
| 1.6 | Anonymous | Request `/organizations/org-a/audio-assets/asset-id/content` | 401 Unauthorized |
| 1.7 | OWNER (org-a) with revoked session | Request asset content | 401 Unauthorized |
| 1.8 | OWNER (org-a) | Request `/organizations/org-a/audio-assets/asset-id/content` with `Range` header | Verify metadata not in response body |

**Evidence:** Screenshots + HTTP response headers (Content-Range, Content-Type)

---

## 6. Gap 3 — Historical Resource Monitoring

| Step | Role | Action | Expected |
|------|------|--------|----------|
| 6.1 | OPERATIONS_ADMIN | `GET /platform/operations/metrics` | 200 OK, JSON metrics |
| 6.2 | OWNER (org-a) | `GET /platform/operations/metrics` | 403 Forbidden |
| 6.3 | Anonymous | `GET /platform/operations/metrics` | 401 Unauthorized |
| 6.4 | TECHNICAL_ADMIN | `GET /platform/technical/audit` | 200 OK |
| 6.4 | OPERATIONS_ADMIN | `GET /platform/technical/audit` | 403 Forbidden |
| 6.5 | PLATFORM_OWNER | `GET /platform/audit/organizations` | 200 OK |
| 6.6 | BILLING_ADMIN | `GET /platform/operations/metrics` | 403 Forbidden |
| 6.7 | OWNER (org-a) | `GET /platform/support/organizations/org-b` | 403 Forbidden |
| 6.8 | PLATFORM_OWNER | `GET /platform/support/organizations/org-b` | 200 OK, contains org-b data |
| 6.9 | OWNER (org-a) | `GET /platform/support/organizations/org-b/diagnostics` | 403 Forbidden |

**Evidence:** HTTP status codes + response body inspection

---

## 7. Gap 4 — Provider Credential Rotation

| Step | Role | Action | Expected |
|------|------|--------|----------|
| 7.1 | PLATFORM_OWNER | `PUT /platform/voice-providers/SANDBOX/rotation` with CSRF + apiKey | 200 OK, credential rotated |
| 7.2 | Anonymous | Same request | 401 Unauthorized |
| 7.3 | PLATFORM_OWNER | Same request WITHOUT CSRF | 403 Forbidden (CSRF) |
| 7.4 | OPERATIONS_ADMIN | Same request WITH CSRF | 403 Forbidden |
| 7.5 | TECHNICAL_ADMIN | Same request WITH CSRF | 403 Forbidden |
| 7.6 | PLATFORM_OWNER | Verify credential redacted in response | No apiKey in response body |
| 7.7 | PLATFORM_OWNER | Verify audit event created | `securityAuditEvent` with action `platform.voice_provider.credential_rotated` |
| 7.8 | PLATFORM_OWNER | Attempt replay with old key | 401 Unauthorized (verification invalidated) |

**Evidence:** HTTP responses + audit log screenshots

---

## 8. Gap 5 — Browser Session Boundaries

| Step | Role | Action | Expected |
|------|------|--------|----------|
| 8.1 | OWNER (org-a) | Login, then open second tab, revoke session in DB | Original tab: 401 on next request |
| 8.2 | OWNER (org-a) | Login, wait for session expiry | Next request: 401 Unauthorized |
| 8.3 | OWNER (org-a) | Login, then delete membership in another tab | Next request: 403 Forbidden |
| 8.3 | OWNER (org-a) | Login, then role downgrade ADMIN→VIEWER | Next billing request: 403 Forbidden |
| 8.4 | OWNER (org-a) | Open `/organizations/org-b/campaigns` | 404 Not Found (concealed) |
| 8.5 | Anonymous | Access any authenticated route | 401 Unauthorized, redirect to sign-in |
| 8.6 | OWNER (org-a) | Inspect response for `/organizations/org-a/wallet` | No `passwordHash`, `tokenHash`, `apiKey` in body |
| 8.7 | PLATFORM_OWNER | Access `/platform/support/organizations/org-b` | 200, contains org-b ID |
| 8.8 | PLATFORM_OWNER | Access `/platform/support/organizations/org-b/diagnostics` | 403 Forbidden |

**Evidence:** Browser devtools network tab + response body inspection

---

## 9. Cross-Cutting Verification

### 9.1 Role-Switch Matrix (All 10 Roles)
For each role in the matrix, verify:
- [ ] Allowed routes return 200
- [ ] Denied routes return 401/403/404
- [ ] Session revocation works
- [ ] Cross-organization access denied (404 concealed)
- [ ] Expired session denied
- [ ] No sensitive data in responses

### 9.2 Session Isolation
- [ ] Two tabs with different roles don't leak permissions
- [ ] Cookie isolation between roles
- [ ] CSRF token bound to session

### 9.3 Audit Evidence
- [ ] Every denied access creates security audit event
- [ ] Every credential rotation creates audit event
- [ ] Emergency stops create audit events with before/after state

---

## 10. Evidence Collection

| Artifact | Storage |
|----------|---------|
| Screenshots | `role-switch-artifacts/*.png`, `audio-browser-artifacts/*.png` |
| HTTP logs | GitHub Actions artifact `role-switch-browser-artifacts` |
| Audit exports | Manual export from `/platform/audit/organizations` |
| Network HAR files | Browser devtools export per role |

---

## 11. Sign-Off

| Role | Name | Date | Signature |
|------|------|------|-----------|
| Platform Owner (Lead) | | | |
| Customer Owner (Witness) | | | |
| Security Engineer | | | |

**Approval required:** All three signatories must confirm all test steps pass before W7-03 acceptance.

---

## 12. Escalation

| Finding | Action |
|---------|--------|
| Any cross-tenant data leak | **STOP** — Release blocker. Document, isolate, notify security lead immediately. |
| Any role bypass | **STOP** — Release blocker. Do not deploy. |
| Missing audit event | **STOP** — Release blocker. Fix before proceeding. |
| Minor UI discrepancy | Document, create follow-up ticket, not a blocker. |

---

## 13. Appendix — Route Reference

### Organization Routes (Customer)
| Route | Min Role | Methods |
|-------|----------|---------|
| `/organizations/:org/campaigns` | CAMPAIGN_MANAGER | GET, POST, PATCH, DELETE |
| `/organizations/:org/reports/campaign-status` | VIEWER | GET |
| `/organizations/:org/analytics/summary` | CAMPAIGN_MANAGER | GET |
| `/organizations/:org/analytics/calls.csv` | CAMPAIGN_MANAGER | GET |
| `/organizations/:org/wallet` | BILLING | GET |
| `/organizations/:org/billing` | BILLING | GET, PATCH |
| `/organizations/:org/wallet/top-ups` | BILLING | POST |

### Platform Routes
| Route | Min Role | Methods |
|-------|----------|---------|
| `/platform/operations/organizations` | OPERATIONS_ADMIN | GET |
| `/platform/operations/campaigns` | OPERATIONS_ADMIN | GET |
| `/platform/operations/metrics` | OPERATIONS_ADMIN | GET |
| `/platform/operations/organizations/:org/campaigns/:id/emergency-stop` | OPERATIONS_ADMIN | POST |
| `/platform/audit/organizations` | PLATFORM_OWNER | GET |
| `/platform/technical/audit` | TECHNICAL_ADMIN | GET |
| `/platform/support/organizations` | PLATFORM_OWNER | GET |
| `/platform/support/organizations/:org/diagnostics` | PLATFORM_OWNER | GET |
| `/platform/billing-admin/organizations` | BILLING_ADMIN | GET |
| `/platform/voice-providers/:env/rotation` | PLATFORM_OWNER | PUT |

---

**End of Procedure**  
This document must be stored in the release artifacts and referenced in the release notes.
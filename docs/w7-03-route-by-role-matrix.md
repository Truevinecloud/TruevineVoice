# W7-03 Route-by-Role Security Matrix

## Public Endpoints (No Authentication)

| Method | Route | Guard | Permission | Notes |
|--------|-------|-------|------------|-------|
| GET | /health | None | None | Health check |
| POST | /africa-talking-callback/* | None | None | Provider callback |
| POST | /local-callback/* | None | None | Local callback |

## Customer Endpoints (Session + Organization)

| Method | Route | Guard | Permission | Scope |
|--------|-------|-------|------------|-------|
| GET | /auth/me | Session | None | Self |
| POST | /auth/sign-in | Session | None | Public auth |
| POST | /auth/sign-out | Session | None | Self |
| GET | /organizations | Session+Org | organization:read | Org-scoped |
| GET | /organizations/:id | Session+Org | organization:read | Org-scoped |
| POST | /organizations | Session+Org | organization:write | Org-scoped |
| GET | /contacts | Session+Org | contacts:read | Org-scoped |
| POST | /contacts | Session+Org | contacts:write | Org-scoped |
| GET | /contacts/:id | Session+Org | contacts:read | Org-scoped |
| PUT | /contacts/:id | Session+Org | contacts:write | Org-scoped |
| DELETE | /contacts/:id | Session+Org | contacts:write | Org-scoped |
| GET | /audio | Session+Org | audio:read | Org-scoped |
| POST | /audio | Session+Org | audio:write | Org-scoped |
| GET | /audio/:id/stream | Session+Org | audio:read | Org-scoped |
| GET | /campaigns | Session+Org | campaigns:read | Org-scoped |
| POST | /campaigns | Session+Org | campaigns:write | Org-scoped |
| GET | /campaigns/:id | Session+Org | campaigns:read | Org-scoped |
| PUT | /campaigns/:id | Session+Org | campaigns:write | Org-scoped |
| DELETE | /campaigns/:id | Session+Org | campaigns:write | Org-scoped |
| GET | /billing | Session+Org | billing:read | Org-scoped |
| POST | /billing/top-up | Session+Org | billing:write | Org-scoped |
| GET | /reports | Session+Org | reports:read | Org-scoped |
| GET | /reports/export | Session+Org | reports:export | Org-scoped |
| GET | /support | Session+Org | support:read | Org-scoped |
| POST | /support | Session+Org | support:write | Org-scoped |

## Platform Endpoints (Session + Platform)

| Method | Route | Guard | Permission | Scope |
|--------|-------|-------|------------|-------|
| GET | /platform/operations/me | Session+Platform | platform:operations:read | Platform |
| GET | /platform/operations/organizations | Session+Platform | platform:tenant:read | Platform |
| GET | /platform/operations/campaigns | Session+Platform | platform:operations:read | Platform |
| GET | /platform/operations/health | Session+Platform | platform:operations:read | Platform |
| GET | /platform/operations/metrics | Session+Platform | platform:operations:read | Platform |
| GET | /platform/operations/pilot-metrics/report | Session+Platform | platform:operations:read | Platform |
| POST | /platform/operations/organizations/:id/campaigns/:id/emergency-stop | Session+Platform+CSRF | platform:operations:write | Platform |
| GET | /metrics | Session+Platform | platform:operations:read | Platform |
| GET | /platform-admin/* | Session+Platform | platform:admin:* | Platform |
| GET | /audit/* | Session+Platform | platform:audit:read | Platform |
| GET | /technical/* | Session+Platform | platform:technical:read | Platform |
| GET | /billing-admin/* | Session+Platform | platform:billing:read | Platform |
| GET | /analytics/* | Session+Platform | platform:analytics:read | Platform |
| POST | /payments/providers/* | Session+Platform | platform:payments:write | Platform |
| GET | /custom-roles/* | Session+Platform | platform:roles:read | Platform |
| POST | /custom-roles/* | Session+Platform | platform:roles:write | Platform |

## Controller Guard Summary

| Controller | Guards | Permission Decorator |
|-----------|--------|---------------------|
| africa-talking-callback | 0 | None (public callback) |
| analytics | 7 | platform:analytics:read |
| audio | 7 | audio:read/write |
| audit | 5 | platform:audit:read |
| auth | 7 | None (auth endpoints) |
| billing | 6 | billing:read/write |
| billing-admin | 10 | platform:billing:read/write |
| campaigns | 8 | campaigns:read/write |
| contacts | 19 | contacts:read/write |
| custom-roles | 9 | platform:roles:read/write |
| health | 0 | None (public health) |
| local-callback | 0 | None (local callback) |
| observability | 2 | platform:operations:read |
| operations | 8 | platform:operations:read/write |
| organizations | 13 | organization:read/write |
| payment-intents | 2 | billing:read/write |
| payment-providers | 6 | platform:payments:read/write |
| top-up-integration | 2 | billing:write |
| platform-admin | 6 | platform:admin:* |
| sms-fallback | 2 | campaigns:write |
| support | 13 | support:read/write |
| technical | 7 | platform:technical:read |

## Identified Gaps

### Gap 1: Audio Streaming Authorization
- **Route**: GET /audio/:id/stream
- **Current coverage**: Basic audio read permission
- **Missing**: Foreign-tenant audio denial, HTTP byte-range authorization, anonymous denial, revoked-session denial
- **Priority**: P0 (data exposure risk)

### Gap 2: Reports and Exports
- **Route**: GET /reports, GET /reports/export
- **Current coverage**: Basic reports:read permission
- **Missing**: Cross-tenant report denial, CSV export authorization, manipulated org/campaign identifiers
- **Priority**: P0 (data leakage risk)

### Gap 3: Historical Resource Monitoring
- **Route**: GET /metrics, GET /platform/operations/metrics, GET /platform/operations/pilot-metrics/report
- **Current coverage**: Basic platform:operations:read
- **Missing**: Customer account denial, anonymous denial, insufficient permission denial, Admin proxy authorization
- **Priority**: P1 (infrastructure exposure risk)

### Gap 4: Provider Credential Rotation
- **Route**: POST /payments/providers/*
- **Current coverage**: Basic platform:payments:write
- **Missing**: CSRF protection verification, credential redaction, audit evidence, verification invalidation
- **Priority**: P1 (credential exposure risk)

### Gap 5: Browser Session Boundaries
- **Current coverage**: Basic session separation
- **Missing**: Cross-tenant navigation denial, session revocation, expired sessions, sensitive data in browser responses
- **Priority**: P1 (session security)

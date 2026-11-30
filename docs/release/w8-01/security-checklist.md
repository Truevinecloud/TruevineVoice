# W8-01 Security Readiness Checklist

This checklist is a non-destructive readiness artifact. It does not weaken controls and does not claim production acceptance.

| Control | Evidence | Status |
|---|---|---|
| Authentication and session management | `apps/api/src/auth/*`, `packages/auth/src/*` | Implemented, not accepted |
| Password handling | `packages/auth/src/passwords.ts`, auth tests | Implemented, not accepted |
| RBAC | `packages/auth/src/permissions.ts`, RBAC docs/tests | Implemented, not accepted |
| Tenant isolation | `docs/rbac-012-tenant-isolation.md`, boundary harness | Partially implemented, live QA pending |
| Platform Owner permissions | Platform admin code, owner bootstrap runbook | Partially implemented |
| Sensitive administrative actions | `apps/api/src/auth/sensitive-audit.ts`, RBAC-013 docs | Implemented, migration acceptance pending |
| API authorization | Guards and permission decorators | Implemented, not accepted |
| Rate limiting | Auth and technical guards | Implemented, not accepted |
| Input validation | DTO parsers and service validation | Implemented, not accepted |
| Secret management | `.github/workflows/ci.yml`, ADRs 0024/0030 | Open governance finding |
| Provider credential encryption | Voice provider services and ADRs | Implemented, not accepted |
| Webhook authentication | Africa's Talking callback code | Implemented, fail-closed, not accepted |
| HTTPS/TLS | Deployment and VPS hardening docs | Implemented, not accepted |
| Database and Redis exposure | VPS hardening and Compose docs | Implemented, not accepted |
| Dependency vulnerabilities | Lockfile and CI | Not evidenced in this audit |
| Deployment credentials | GitHub Actions and deploy script | Integrated, not accepted |
| Backup confidentiality | Backup scripts and ADR 0031 | Implemented, activation pending |
| Sensitive information in logs | Audit and observability docs | Partially evidenced |

## Open findings

- Required GitHub status checks and approvals are not enforced as documented.
- Secret scanning and credential-like path review remain open.
- Credential rotation confirmation is unavailable.
- No production security acceptance has been recorded.

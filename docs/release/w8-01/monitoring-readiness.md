# W8-01 Monitoring Readiness

## Existing implementation

- API health: `apps/api/src/health/health.controller.ts`, `apps/api/src/health/health.service.ts`.
- API metrics: `apps/api/src/observability/observability.controller.ts`, `apps/api/src/observability/observability.service.ts`.
- Worker metrics: `apps/worker/src/health/observability.service.ts`, `apps/worker/src/health/queue-metrics.service.ts`.
- Alert configuration: `packages/shared/src/observability-config.ts`.
- Pilot monitoring baseline: `docs/pilot/w7-01/pilot-monitoring-checklist.md`.

## Readiness checklist

| Item | Evidence | Status |
|---|---|---|
| API availability | Health controller and tests | Implemented, not accepted |
| Web/Admin availability | Deployment verification and PM2 | Partially evidenced |
| Worker availability | Worker health and queue metrics | Implemented, not accepted |
| PostgreSQL | Health service probe | Implemented, not accepted |
| Redis | Health service probe | Implemented, not accepted |
| Queue backlog | `queue-metrics.service.ts`, queue backlog runbook | Implemented, not accepted |
| Campaign processing | Worker observability | Partially evidenced |
| Provider failures | Worker observability and provider runbook | Partially evidenced |
| Callback processing | Callback code and metrics | Partially evidenced |
| Wallet reconciliation failures | Ledger reconciliation runbook | Partially evidenced |
| Disk, memory, CPU | Shared observability config and worker metrics | Partially evidenced |
| Backup failures | Backup monitor script | Implemented, not accepted |
| Security events | Support-access audit alerting runbook | Partially evidenced |
| Alert delivery and escalation | Support-access audit alerting runbook | Not verified |

## Required before acceptance

- Approved thresholds and recipients.
- One clearly labelled synthetic alert with acknowledgement.
- Healthy ingestion verification.
- Evidence attached to the release gate.

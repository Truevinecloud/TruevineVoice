# Queue backlog runbook

## Purpose

Respond to BullMQ backlog or stalled campaign dispatch in a controlled way.

## Detection

- Worker health and queue metrics from `apps/worker/src/health/queue-metrics.service.ts`.
- PM2 logs and `/health` dependency status.
- Observability metrics endpoint requiring `platform:operations:read`.

## Triage

1. Confirm worker process health and Redis connectivity.
2. Identify backlog by queue name and job state.
3. Check for emergency-stopped campaigns before retrying dispatch.
4. Do not manually mutate queue payloads; jobs are coordination state only.

## Recovery

1. Restore worker availability first.
2. Re-run the normal dispatch path; do not create duplicate business facts.
3. If a job is genuinely stuck, use the documented retry path and record the idempotency key.
4. If Redis is flushed, recover from PostgreSQL alone per ADR 0003.

## Evidence to record

- Queue name, job counts, worker status, Redis status, corrective action and result.

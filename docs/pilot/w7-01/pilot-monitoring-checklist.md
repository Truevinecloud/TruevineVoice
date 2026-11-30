# W7-01 Pilot Monitoring Checklist

## Purpose

Operational checklist for resource monitoring during pilot period. References existing approved monitoring functionality (W6-02 observability implementation). All thresholds require Platform Owner or Operations approval before use.

---

## Monitoring Architecture Reference

**Existing Implementation** (W6-02, staged in `fix/w6-02-observability-acceptance`):

| Component | Location | Metrics Collected |
|-----------|----------|-------------------|
| `HostResourceCollector` | `packages/shared/src/observability.ts` | CPU, memory, disk, load |
| `ProviderFailureCounter` | `packages/shared/src/observability.ts` | Provider error counts by kind |
| `PaymentFailureCounter` | `packages/shared/src/observability.ts` | Payment error counts |
| `ProviderMonitor` | `packages/shared/src/provider-monitoring.ts` | Provider health, success rate, consecutive failures |
| `AlertEvaluationService` | `packages/shared/src/alert.ts` | Rule evaluation, state transitions |
| `AlertTrackerStore` | `packages/shared/src/alert-tracker-store.ts` | Multi-instance deduplication (Redis) |
| `ObservabilityService` (API) | `apps/api/src/observability/observability.service.ts` | Host + provider + payment metrics |
| `ObservabilityService` (Worker) | `apps/worker/src/health/observability.service.ts` | Host + queue metrics |

**Collection Interval**: 30 seconds (configurable)
**Alert Evaluation**: Per collection cycle
**Notification**: Structured log + optional webhook/email (not yet configured)

---

## Monitoring Checklist

### 1. Host Infrastructure

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| CPU Utilization (%) | `host.cpuPercent` | ❌ Not measured | ❌ Not approved | | | | | |
| Memory Utilization (%) | `host.memoryUsedPercent` | ❌ Not measured | ❌ Not approved | | | | | |
| Disk Free Space (%) | `host.diskFreePercent` | ❌ Not measured | ❌ Not approved | | | | | |
| Load Average (1m) | `host.load1` | ❌ Not measured | ❌ Not approved | | | | | |
| Load Average (5m) | `host.load5` | ❌ Not measured | ❌ Not approved | | | | | |

### 2. PostgreSQL Database

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Connection Count | `health.postgres` | ❌ Not measured | ❌ Not approved | | | | | |
| Connection Utilization (%) | `pg_stat_activity` count / max_connections | ❌ Not measured | ❌ Not approved | | | | | |
| Query Latency (p95) | Not implemented | ❌ N/A | ❌ Not approved | | | | | |
| Replication Lag | Not applicable (single) | N/A | N/A | | | | | |
| Database Size | `pg_database_size` | ❌ Not measured | ❌ Not approved | | | | | |
| Long-running Queries | `pg_stat_activity` | ❌ Not measured | ❌ Not approved | | | | | |

### 3. Redis

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Connection Count | `health.redis` | ❌ Not measured | ❌ Not approved | | | | | |
| Memory Used (%) | `redis.info memory` | ❌ Not measured | ❌ Not approved | | | | | |
| Command Latency (p95) | Not implemented | ❌ N/A | ❌ Not approved | | | | | |
| Keyspace Hit Rate | `redis.info stats` | ❌ Not measured | ❌ Not approved | | | | | |
| Blocked Clients | `redis.info clients` | ❌ Not measured | ❌ Not approved | | | | | |

### 4. Worker Availability

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Worker Process Count | PM2 / process list | ❌ Not measured | ❌ Not approved | | | | | |
| Worker Health Endpoint | `/health` on worker | ❌ Not measured | ❌ Not approved | | | | | |
| Queue Processing Rate | BullMQ metrics | ❌ Not measured | ❌ Not approved | | | | | |

### 5. Queue Depth & Delays

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Waiting Jobs | `queue.waiting` | ❌ Not measured | ❌ Not approved | | | | | |
| Active Jobs | `queue.active` | ❌ Not measured | ❌ Not approved | | | | | |
| Failed Jobs | `queue.failed` | ❌ Not measured | ❌ Not approved | | | | | |
| Delayed Jobs | `queue.delayed` | ❌ Not measured | ❌ Not approved | | | | | |
| Oldest Waiting Age (ms) | `queue.oldestWaitingAgeMs` | ❌ Not measured | ❌ Not approved | | | | | |
| Stalled Jobs | `queue.stalled` | ❌ Not measured | ❌ Not approved | | | | | |

### 6. API Availability & Latency

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| API Health Status | `/health` endpoint | ❌ Not measured | ❌ Not approved | | | | | |
| API Latency (p50) | Not implemented | ❌ N/A | ❌ Not approved | | | | | |
| API Latency (p95) | Not implemented | ❌ N/A | ❌ Not approved | | | | | |
| API Latency (p99) | Not implemented | ❌ N/A | ❌ Not approved | | | | | |
| Error Rate (5xx) | Not implemented | ❌ N/A | ❌ Not approved | | | | | |
| Error Rate (4xx) | Not implemented | ❌ N/A | ❌ Not approved | | | | | |

### 7. Campaign Dispatch & Completion

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Campaigns Active | `Campaign.dispatchState=RUNNING` | ❌ Not measured | ❌ Not approved | | | | | |
| Campaigns Completed | `Campaign.status=COMPLETED` | ❌ Not measured | ❌ Not approved | | | | | |
| Campaigns Emergency Stopped | `Campaign.emergencyStoppedAt not null` | ❌ Not measured | ❌ Not approved | | | | | |
| Dispatch Reservations Held | `CampaignDispatchReservation.state=HELD` | ❌ Not measured | ❌ Not approved | | | | | |
| Dispatch Reservations Released | `CampaignDispatchReservation.state=RELEASED` | ❌ Not measured | ❌ Not approved | | | | | |

### 8. Provider Errors & Callbacks

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Provider Total Requests | `provider.africastalking.total_requests` | ❌ Not measured | ❌ Not approved | | | | | |
| Provider Success Rate (%) | `provider.africastalking.success_rate` | ❌ Not measured | ❌ Not approved | | | | | |
| Provider Failures | `provider.africastalking.failures` | ❌ Not measured | ❌ Not approved | | | | | |
| Provider Consecutive Failures | `provider.africastalking.consecutive_failures` | ❌ Not measured | ❌ Not approved | | | | | |
| Provider Health Status | `provider.africastalking.health_status` | ❌ Not measured | ❌ Not approved | | | | | |
| Callback Receipts Pending | `VoiceCallbackReceipt.status=pending` | ❌ Not measured | ❌ Not approved | | | | | |
| Callback Processing Failures | `VoiceCallbackReceipt.status=failed` | ❌ Not measured | ❌ Not approved | | | | | |

### 9. Wallet & Ledger Reconciliation

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Wallet Balance per Org | `SUM(wallet_entries.amount_minor)` | ❌ Not measured | ❌ Not approved | | | | | |
| Ledger Entry Count | `COUNT(wallet_entries)` | ❌ Not measured | ❌ Not approved | | | | | |
| Unreconciled Voice Usage | `VoiceUsageEvent` without `WalletEntry` | ❌ Not measured | ❌ Not approved | | | | | |
| Reversal Count | `VoiceUsageReversal` count | ❌ Not measured | ❌ Not approved | | | | | |
| Top-up Requests Pending | `TopUpRequest` count | ❌ Not measured | ❌ Not approved | | | | | |

### 10. Provider Expenditure

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Provider Cost (UGX) | `VoiceUsageEvent.providerCostMinor` sum | ❌ Not measured | ❌ Not approved | | | | | |
| Customer Charge (UGX) | `VoiceUsageEvent.customerChargeMinor` sum | ❌ Not measured | ❌ Not approved | | | | | |
| Cost per Call (avg) | Avg of `customerChargeMinor` | ❌ Not measured | ❌ Not approved | | | | | |
| Expenditure vs Budget | Not implemented | ❌ N/A | ❌ Not approved | | | | | |

### 11. Security & Operational Incidents

| Metric | Collector | Baseline | Approved Threshold | Actual | Observation Time | Responsible | Escalation Action | Evidence |
|--------|-----------|----------|-------------------|--------|------------------|-------------|-------------------|----------|
| Failed Login Attempts | `IdentityAuditEvent action=sign_in outcome=DENIED` | ❌ Not measured | ❌ Not approved | | | | | |
| Authorization Denials | `SecurityAuditEvent outcome=DENIED` | ❌ Not measured | ❌ Not approved | | | | | |
| Emergency Stops | `SecurityAuditEvent action=platform.campaign.emergency_stopped` | ❌ Not measured | ❌ Not approved | | | | | |
| Support Access Created | `SupportAccessSession` created | ❌ Not measured | ❌ Not approved | | | | | |
| Audit Persistence Failures | `support_access_denial_audit_failed` log event | ❌ Not measured | ❌ Not approved | | | | | |

---

## Threshold Approval Status

| Threshold Category | Status | Approver | Approval Date | Notes |
|-------------------|--------|----------|---------------|-------|
| Host (CPU, memory, disk) | ❌ **Pending** | Operations + Owner | | Requires baseline measurement first |
| PostgreSQL | ❌ **Pending** | Operations + Owner | | Requires baseline measurement first |
| Redis | ❌ **Pending** | Operations + Owner | | Requires baseline measurement first |
| Queue | ❌ **Pending** | Operations + Owner | | Requires baseline measurement first |
| API Latency | ❌ **Not Implemented** | — | | Need APM or middleware metrics |
| Campaign Dispatch | ❌ **Pending** | Operations + Owner | | Requires baseline measurement first |
| Provider Errors | ❌ **Pending** | Operations + Owner | | Requires baseline measurement first |
| Wallet Reconciliation | ❌ **Pending** | Finance + Owner | | Requires baseline measurement first |
| Security Incidents | ❌ **Pending** | Security + Owner | | Requires baseline measurement first |

---

## Escalation Procedures

### Automated Alerts (via AlertEvaluationService)

| Alert Rule | Metric | Warning Threshold | Critical Threshold | Sustained | Cooldown |
|------------|--------|-------------------|-------------------|-----------|----------|
| Host CPU High | `host.cpuPercent` | ❌ TBD | ❌ TBD | 5 min | 15 min |
| Host Memory High | `host.memoryUsedPercent` | ❌ TBD | ❌ TBD | 5 min | 15 min |
| Host Disk Low | `host.diskFreePercent` | ❌ TBD | ❌ TBD | 1 min | 30 min |
| Queue Waiting High | `queue.waiting` | ❌ TBD | ❌ TBD | 5 min | 15 min |
| Queue Oldest Waiting | `queue.oldestWaitingAgeMs` | ❌ TBD | ❌ TBD | 5 min | 15 min |
| Provider Unhealthy | `provider.*.health_status` | degraded | unhealthy | 2 min | 10 min |
| Provider Consecutive Failures | `provider.*.consecutive_failures` | 3 | 5 | 1 min | 5 min |
| Callback Receipts Stuck | `callback_receipts.pending_age` | 10 min | 30 min | 1 min | 15 min |

**Status**: All thresholds **TBD** — require baseline measurement and owner approval.

### Manual Escalation

| Trigger | Action | Responsible | Timeframe |
|---------|--------|-------------|-----------|
| Critical alert firing | Page/SMS on-call | Operations | Immediate |
| High alert firing > 50% SLA | Escalate to Operations Lead | Assigned Owner | Per SLA |
| Multiple orgs affected | Platform Owner notification | Operations Lead | Immediate |
| Data integrity concern | Freeze affected org, notify Owner | Operations | Immediate |

---

## Pilot Suspension Criteria

| Criterion | Threshold | Action |
|-----------|-----------|--------|
| Host disk < 5% free | `host.diskFreePercent < 5` | Suspend all pilot orgs |
| PostgreSQL connections > 90% | `connection_utilization > 90%` | Suspend non-critical pilots |
| Provider unhealthy > 15 min | `health_status = unhealthy` sustained | Suspend voice campaigns |
| Wallet reconciliation failure | Unreconciled usage > 0 for > 1 hour | Suspend affected org |
| Security incident confirmed | Audit shows breach | Immediate full suspension |

---

## Monitoring Verification Checklist (Pre-Pilot)

- [ ] Observability services deployed to production (API + Worker)
- [ ] Redis-backed AlertTrackerStore operational
- [ ] Notification delivery configured (webhook/email) and tested
- [ ] **Proposed**: Baseline measurements recorded for 7 days pre-pilot (pending owner approval; not an approved mandatory requirement unless supported by authoritative specification)
- [ ] Thresholds approved by Platform Owner and Operations
- [ ] Alert rules configured in `ObservabilityService` (via env/config)
- [ ] Dashboard (OperationsDashboard) displays all pilot metrics
- [ ] On-call rotation established with escalation contacts
- [ ] Weekly monitoring review scheduled
- [ ] Pilot orgs informed of monitoring scope (no tenant data exposed)

---

## Evidence Collection

| Evidence Type | Collection Method | Retention |
|---------------|-------------------|-----------|
| Metric snapshots | ObservabilityService state API | 30 days |
| Alert evaluations | AlertEvaluationService output | 90 days |
| Notification delivery | Structured log + delivery receipts | 90 days |
| Baseline records | Manual recording in this checklist | Pilot duration + 1 year |
| Threshold approvals | Signed approval in Acceptance Register | Permanent |

---

## Notes

1. **No production thresholds invented** — all thresholds marked TBD require baseline measurement and explicit approval
2. **API latency not implemented** — requires middleware or APM integration (future work)
3. **Queue metrics require Worker observability** — ensure Worker service is deployed with observability
4. **Provider metrics require Africa's Talking activation** — sandbox metrics available, production pending
5. **Wallet reconciliation metrics require VoiceUsageEvent processing** — ensure callback worker is running

**Do not claim monitoring readiness without baseline measurements and approved thresholds.**
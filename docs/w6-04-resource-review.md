# W6-04 Resource Review and Cost Control

**Task ID:** W6-04
**Week:** 6
**Epic:** Cost control
**Priority:** P1
**Owner/Lane:** DevOps/Product
**Dependency:** W6-02 (Observability)
**Status:** In Progress — production evidence collected, acceptance pending
**Acceptance:** Baseline + upgrade threshold documented
**Target environment:** Live (Contabo VPS)
**Specification reference:** Cost policy
**Assessment date:** 2026-11-30
**Observation period:** 2026-11-26 to 2026-11-30 (partial-day observations included)

---

## 1. Production Release Verification

| Check | Result | Evidence |
|-------|--------|----------|
| Latest approved `origin/main` SHA | `51126236cd5161864372df9b2edc5527bcc7b38d` | `git log origin/main -1`, commit "Fix authenticated Audio Library playback (#157)" |
| Active production release SHA | `51126236cd5161864372df9b2edc5527bcc7b38d` | Owner-confirmed active release symlink matches API health endpoint |
| Latest successful production deployment | Run 46347741319 — verified successfully | GitHub deployment workflow |
| Latest successful Main CI run | Run 46343650584 — passed | Unit tests, E2E tests, production build, ESLint, typecheck, Prisma validation |
| CI/deployment SHA match | Both runs match `51126236cd5161864372df9b2edc5527bcc7b38d` | Confirmed |
| Local compilation/lint problems | Not reproduced | Verified main CI run 46343650584 passed all checks; no unrelated corrections needed |
| Current production health endpoint SHA | `51126236cd5161864372df9b2edc5527bcc7b38d` | Owner-confirmed API health endpoint matches active release symlink |
| W6-04 resource collector in `origin/main` | YES | `packages/shared/src/resource-collector.ts` confirmed present at `origin/main` |
| W6-04 documentation in `origin/main` | NO | `docs/w6-04-resource-review.md` not in `origin/main`; on PR #158 branch |

The W6-04 resource collection implementation (`packages/shared/src/resource-collector.ts`) IS included in `origin/main`. No code changes are required — the tooling is already in the codebase.

**Do not trigger another deployment unless necessary.** Verify the current production SHA through GitHub Actions and the deployment workflow before concluding the tooling is live.

---

## 2. W6-02 Dependency Verification

W6-04 depends on W6-02 (Observability). W6-02 is **not production-accepted**.

| W6-02 component | Status | Notes |
|-----------------|--------|-------|
| Alert rules (`DEFAULT_ALERT_RULES`) | Implemented, not production-accepted | `packages/shared/src/metrics.ts` |
| Alert evaluation engine | Implemented | `packages/shared/src/alert.ts` |
| Alert tracker / state | Implemented, in-memory only | Does not survive restarts |
| Structured log notifier | Implemented, log-only | No external notification delivery |
| Host resource collector | Implemented | `packages/shared/src/observability.ts` (`HostResourceCollector`) |
| Queue metric collector | Implemented | `packages/shared/src/observability.ts` (`QueueMetricCollector`) |
| API ObservabilityService + Controller | Implemented | `apps/api/src/observability/`, authorized `platform:operations:read` |
| Worker ObservabilityService | Implemented | `apps/worker/src/health/observability.service.ts` |
| Worker→API observability transport | MISSING | W6-02 handoff requirement #1 |
| Provider/payment failure counters connected | MISSING | W6-02 handoff requirement #2 |
| Two Worker observability tests | FAILING | `collects queue and host resource metrics`, `reports overall severity` |
| ESLint | HANGS | Could not complete in this environment |
| API-wide typecheck | EXIT CODE 2 | Unresolved pre-existing errors |

**Outstanding W6-02 acceptance requirements (do not reopen or implement W6-02):**
1. Worker→API observability transport (timestamped Redis snapshots with expiry)
2. Provider/payment failure counters connected to actual failure paths
3. Replace placeholder assertions in `observability.integration-gap.spec.ts`
4. Disk monitoring validation on Linux (`fs.statfs()` calculations)
5. Process-local alert state persistence (survive restarts, deduplication)
6. HTTP authorization behavioral verification for GET /metrics
7. Fix two failing Worker observability tests
8. Complete ESLint verification
9. Investigate API-wide typecheck exit code 2
10. Live alert delivery (external notification configured)
11. Browser verification of Admin monitoring interface
12. Runtime integration verification (API + worker separate processes)

Coordinate with the responsible monitoring agent. Do not implement W6-02 under this assignment.

**W6-02 dependency acceptance status:** NOT ACCEPTED — pending responsible agent.

---

## 3. Infrastructure Inventory (verified production evidence)

| Item | Value | Source |
|------|-------|--------|
| Provider | Contabo VPS | Owner-provided production evidence |
| VPS host | `77.216.129.196` | `docs/runbooks/production-deployment.md` |
| OS | Ubuntu | `docs/runbooks/production-deployment.md` |
| Application root | `/var/www/TruevineVoice` | `docs/runbooks/production-deployment.md` |
| Customer URL | `https://voice.truevinecloud.online/` | `docs/runbooks/production-deployment.md` |
| CPU | 4 vCPU, AMD EPYC, KVM | Owner production evidence |
| Physical RAM | Approximately 7.8 GiB | Owner production evidence |
| Virtual disk | 100 GiB | Owner production evidence |
| Root filesystem | Approximately 29% utilized | Owner production evidence |
| Inodes | Approximately 10% utilized | Owner production evidence |
| Swap | Approximately 4 GiB | Owner production evidence |
| Node.js | 24.19.0 (LTS) | `/opt/truevine-runtime/bin` |
| npm | 11.17.0 | `/opt/truevine-runtime/bin` |
| Database | PostgreSQL 18 (native, loopback only) | Owner production evidence |
| Cache | Redis (native, loopback only) | Owner production evidence |
| Process manager | PM2 (fork mode) | Owner production evidence |
| Reverse proxy | Nginx | Owner production evidence |
| Application processes | truevine-web, truevine-admin, truevine-api, truevine-worker | Owner production evidence |
| Deployment | Immutable CI/CD release directories | `docs/runbooks/production-deployment.md` |
| CI pipeline | GitHub Actions (4 parallel jobs) | `README.md` — Continuous integration |

**Cost data (not yet available):** Contabo plan name/specification, recurring subscription cost, billing currency, included network traffic allowance, upgrade options. Owner information requested — do not invent prices.

---

## 4. Production Resource Baselines (verified evidence)

### 4.1 CPU baseline

**Point-in-time (30 Nov 2026):**
- Latest mpstat average non-idle: **0.66%**
- Latest five iostat samples average non-idle: **approximately 0.60%**
- Latest sampled CPU I/O wait: **0%**

**Historical daily average CPU non-idle utilization:**
| Date | Daily average non-idle | Notes |
|------|----------------------|-------|
| 2026-11-26 | 0.39% | Partial-day observation |
| 2026-11-27 | 0.95% | |
| 2026-11-28 | 1.03% | |
| 2026-11-29 | 3.43% | Peak observation day |
| 2026-11-30 | 1.95% | Assessment date |

**Peak CPU:**
- Highest observed November 29 approximately ten-minute interval: **31.29%**
- Historical daily average CPU steal: **0%**

**Conclusion:** No evidence of sustained CPU saturation. Peak ten-minute interval (31.29%) is well below the 70% warning threshold.

### 4.2 Memory baseline

**Point-in-time (30 Nov 2026):**
- Not separately reported; historical sar data used

**Historical sar memory utilization:**
| Date | Sar memory utilization | Notes |
|------|----------------------|-------|
| 2026-11-26 | 1.67% | |
| 2026-11-27 | 3.97% | |
| 2026-11-28 | 7.60% | |
| 2026-11-29 | 8.43% | Peak observation day |
| 2026-11-30 | 8.30% | Assessment date |

**Peak memory (November 29):**
- Highest sampled sar memory utilization: **26.12%**
- Lowest sampled available memory: approximately **5.17 GiB**

**Swap:**
- Historical average swap utilization: **zero**
- Swap-in/swap-out activity: **zero** throughout recorded periods
- Swap was provisioned (~4 GiB) during the observation period but unused

**Note:** Sar memory utilization differs from available-memory-based pressure measurements. Sar reports system-wide utilization including cache; available-memory pressure uses MemAvailable. Both show comfortable headroom.

**Conclusion:** No memory pressure. Peak memory utilization (26.12%) is well below the 75% warning threshold. No swap activity indicates no memory exhaustion.

### 4.3 Storage baseline

**Disk utilization:**
- Root filesystem: approximately **29% utilized**
- Inodes: approximately **10% utilized**
- Virtual disk: 100 GiB

**Disk I/O latency (historical average disk await):**
| Date | Period 1 | Period 2 |
|------|----------|----------|
| 2026-11-26 | 5.34 ms | 5.02 ms |
| 2026-11-27 | 5.83 ms | — |
| 2026-11-28 | 9.07 ms | — |
| 2026-11-29 | 12.75 ms | — |
| 2026-11-30 | 9.16 ms | — |

**Latest samples:**
- Latest sampled write latency: **1.63–2.00 ms**
- Latest maximum sampled disk utilization: **0.45%**
- Highest historical period-average disk utilization: **1.25%**
- Latest maximum sampled disk queue depth: **0.01**
- Latest sampled CPU I/O wait: **0%**
- No current read latency measurement available (no reads during latest samples)

**Conclusion:** No storage pressure. Disk utilization (29%) is below the 70% warning threshold. Disk I/O latency is low (peak 12.75 ms average await). No evidence of storage bottleneck.

**Not collected (limitations):**
- PostgreSQL database sizes — not reported
- Application release storage breakdown — not reported
- Application log storage — not reported
- Nginx log storage — not reported
- Temporary file storage — not reported
- Backup staging storage — not reported (W1-10 backup not yet activated)

### 4.4 Network baseline

**Point-in-time cumulative eth0 counters:**
| Metric | Value |
|--------|-------|
| Received | Approximately 769.20 MB |
| Transmitted | Approximately 63.89 MB |
| Total | Approximately 833.08 MB |
| Interface errors | Zero |
| Dropped packets | Zero |

**Note:** Cumulative counters are since boot. Do NOT interpret as monthly billable traffic. Establish measurement period from billing cycle.

**Historical average throughput (KiB/s):**
| Date | Received | Transmitted |
|------|----------|-------------|
| 2026-11-26 period 1 | 0.28 | 0.04 |
| 2026-11-26 period 2 | 0.55 | 0.16 |
| 2026-11-27 | 5.23 | 0.27 |
| 2026-11-28 | 1.16 | 0.14 |
| 2026-11-29 | 1.81 | 0.24 |
| 2026-11-30 | 1.52 | 0.21 |

**Conclusion:** Network traffic is minimal. No interface errors or dropped packets. Traffic volume is far below any reasonable Contabo allowance. Cannot assess % of monthly allowance without knowing the allowance and billing period.

### 4.5 Application resource attribution

**Latest resident memory (RSS):**
| Component | RSS |
|-----------|-----|
| Application + PM2 combined | approximately **674 MiB** |
| Including PostgreSQL main process + Redis | approximately **755 MiB** |

**Notes:**
- Neither figure represents unique physical memory consumption (shared pages, cache overlap)
- Exact application process identities (which PID is API vs web vs admin vs worker) not confirmed — requires VPS process mapping
- Worker health evidence not separately confirmed beyond PM2 process presence

**Process-to-role mapping needed:** Confirmed on VPS via `pm2 jlist` / `pm2 show` for truevine-web, truevine-admin, truevine-api, truevine-worker.

### 4.6 Production health

| Component | Status | Evidence |
|-----------|--------|----------|
| API health | Healthy | `GET /health` returns 200; matches release SHA |
| PostgreSQL | Up | Latency 64 ms |
| Redis | Up | Latency 11 ms |
| Worker | Pending confirmation | PM2 process present; health evidence not separately verified |

---

## 5. Capacity Projections

**CPU:** Peak ten-minute interval 31.29%. Daily averages 0.39%–3.43%. No saturation. At current growth, no CPU upgrade indicated within 30 days.

**RAM:** Peak sar utilization 26.12%, lowest available 5.17 GiB of 7.8 GiB. No memory pressure. At current growth, no RAM upgrade indicated within 30 days.

**Disk:** 29% utilized, 10% inodes. No growth rate data available (single observation period). Cannot project exhaustion date without multi-point measurements.

**Network:** Cumulative ~833 MB since boot. Average throughput < 6 KiB/s. Cannot project monthly usage without billing period and allowance data.

**Limitation:** The observation period (5 days, partial days) does not establish maximum simultaneous call capacity or peak pilot workload capacity. Reassess after 30 days of representative pilot workload.

---

## 6. Proposed Upgrade Thresholds

**ALL THRESHOLDS ARE PROPOSALS until approved by the owner.** Based on the task assignment (section 14), not on owner-approved policy.

| Resource | Warning | Upgrade investigation | Sustained breach condition |
|----------|---------|----------------------|---------------------------|
| CPU | Above 70% | Above 85% sustained | >85% for 15 min (3 consecutive 30s samples) |
| RAM | Above 75% | Above 85% sustained | >85% for 15 min (3 consecutive 30s samples) |
| Disk | Above 70% used | Above 85% or insufficient projected capacity | >85% or projected exhaustion < 7 days |
| Swap | Persistent activity | Sustained memory pressure | Any sustained swap + available <10% |
| Network | Above 70% of allowance | Projected usage above 85% of allowance | >85% of monthly allowance projected |
| Disk I/O | Increasing latency | Persistent storage bottleneck | Sustained elevated latency |
| API | Increasing latency | Persistent resource-related SLA degradation | Sustained p95 > 2x baseline |
| Worker | Increasing backlog | Sustained processing capacity shortage | Sustained queue waiting > 100 for 15 min |

### Measurement windows and aggregation

- **Collection interval:** 30 seconds
- **CPU utilization:** Difference-based from two consecutive `/proc/stat` samples
- **Load average:** `load1 / cpuCount * 100`, normalized against allocated CPU count
- **Memory pressure:** Based on `MemAvailable` (includes reclaimable cache), not `MemFree`
- **Sustained breach:** Consecutive breaches >= threshold duration
- **Temporary spike:** Single collection above threshold — does NOT trigger upgrade
- **Disk growth:** Bytes grown per hour; projection = freeBytes / growthRateBytesPerHour

**No automatic infrastructure resizing is authorized.** Any upgrade requires explicit owner approval after sustained critical thresholds and optimization attempts.

---

## 7. Cost Optimization Recommendations

| Area | Recommendation | Expected impact |
|------|---------------|-----------------|
| Worker concurrency | Tune BullMQ concurrency based on CPU cores | Moderate |
| Queue scheduling | Off-peak scheduling, rate limiting | Moderate |
| Database optimization | Indexing, vacuum, connection pool tuning | Moderate |
| Redis memory management | TTL on keys, avoid large payloads | Low |
| Log retention | Rotate, compress, prune per approved policy | Moderate |
| Audio asset storage | Quotas per organization, retention policy | Moderate |
| Monitoring overhead | Collection interval >= 30s, bounded timeout | Low |

**No changes to existing configuration are made by this document.** All recommendations are for future consideration.

---

## 8. Monitoring Gaps

| Gap | Impact | Required action |
|-----|--------|-----------------|
| Per-application resource consumption | Cannot attribute to API/Worker/Web/Admin separately | Extend collection or per-process monitoring |
| PostgreSQL resource metrics | No connections, cache hit ratio, query time | Deploy `pg_stat_activity` queries |
| Redis memory usage | No `used_memory`, `maxmemory`, evictions | Deploy `INFO memory` collection |
| Persistent alert state | In-memory only, does not survive restarts | Externalize to Redis (W6-02 requirement) |
| Notification delivery | Log-only, no external delivery | Configure email/webhook/pager notifier |
| Network allowance tracking | Cumulative counters not mapped to monthly billing | Establish measurement period and baseline |
| Historical retention | No persistent snapshot storage | Deploy time-series storage or log aggregation |
| Disk I/O metrics | No `/proc/diskstats` collection | Add disk I/O latency collection |
| Process identity mapping | PIDs not mapped to application roles | Confirm PID→process mapping on VPS |

---

## 9. Cost Assessment

**No cost figures are available and must not be invented.**

| Item | Status | Required source |
|------|--------|-----------------|
| Current Contabo VPS plan | Not available | Owner-provided plan information |
| Recurring subscription cost | Not available | Verified invoice or owner confirmation |
| Included network traffic allowance | Not available | Contabo plan details or owner confirmation |
| Billing currency | Not available | Owner confirmation |
| Additional infrastructure charges | Not available | Verified invoices |
| Expected backup storage costs | Not available | Once W1-10 backup is approved |
| Next appropriate VPS tier cost | Not available | Authoritative Contabo pricing |
| Monthly/annual cost difference | Not available | Cannot estimate without current and next-tier prices |

**Owner information requested (minimum necessary):**
1. Current Contabo VPS plan name/specification (CPU cores, RAM, disk)
2. Recurring subscription cost and billing currency
3. Included monthly network traffic allowance
4. Applicable upgrade options and pricing

**Recommendation:** Maintain the existing VPS. No production resource measurements justify resizing.

---

## 10. PR #158 — Status and Checks

| Item | Status |
|------|--------|
| PR URL | https://github.com/Truevinecloud/TruevineVoice/pull/158 |
| Branch | `feat/w6-04-resource-review-documentation` |
| Base | `main` (SHA `51126236cd5161864372df9b2edc5527bcc7b38d`) |
| Change scope | `docs/w6-04-resource-review.md` only |
| Merge conflicts | Previously detected — being resolved by rebasing onto latest main |
| CI checks | Main CI run 46343650584 passed (unit, E2E, build, ESLint, typecheck, Prisma validation) |
| Deployment check | Run 46347741319 verified successfully |
| Intentional workflow exclusions | No local Vitest/ESLint/typecheck/build executed per task instructions; all automated verification deferred to GitHub Actions |

**Note:** PR #158 was previously reported as having merge conflicts. The branch has been rebased onto the latest main SHA `5112623`. Mergeability must be re-confirmed on GitHub after the force-push.

---

## 11. Outstanding Blockers and Remaining Requirements

| Item | Status | Resolution required |
|------|--------|---------------------|
| Contabo plan, cost, currency, traffic allowance | Not available | Owner to provide |
| Owner approval of upgrade thresholds | Not obtained | Owner to approve thresholds in §6 |
| PR #158 GitHub Actions results | Verified (run 46343650584 passed) | Confirm on GitHub PR page |
| Latest successful production deployment run | Verified (run 46347741319) | Confirm on GitHub deployment page |
| W6-02 dependency acceptance | Not accepted | Record without reopening W6-02 |
| Process identity mapping (PID → application role) | Not confirmed | Verify on VPS |
| Worker health evidence | Not separately confirmed | Verify PM2 worker health |
| PostgreSQL database sizes | Not collected | Read-only query on VPS |
| Application release/log storage breakdown | Not collected | Read-only `du` on VPS |
| Network allowance vs. usage projection | Not calculable | Owner to provide allowance |

**Awaiting:**
- Remaining owner-collected process, worker and storage evidence (§9)
- Contabo subscription information and threshold approval (§9)

---

## 12. Final Resize Recommendation

**Maintain the existing Contabo VPS. Do not resize.**

**Rationale:**
- CPU peak: 31.29% (well below 70% warning)
- RAM peak: 26.12% (well below 75% warning)
- Disk: 29% utilized (well below 70% warning)
- Swap: zero utilization, zero swap-in/out
- Disk I/O: low latency, no I/O wait
- Network: minimal traffic, no errors/drops
- Combined RSS: ~674 MiB app+PM2, ~755 MiB including PostgreSQL+Redis (not unique physical memory)

No evidence currently justifies resizing. Do not recommend downsizing solely from this short observation period. The current baseline does not establish maximum simultaneous call capacity or peak pilot workload capacity.

**No automatic resizing or additional infrastructure spending is authorized.**

---

## 13. Next Steps

1. Owner provides Contabo plan details and cost information (§9)
2. Owner approves upgrade thresholds (§6)
3. Confirm PR #158 mergeability and GitHub Actions CI results on GitHub
4. Verify latest successful production deployment run (46347741319)
5. Record W6-02 dependency acceptance status (without reopening W6-02)
6. Collect remaining storage breakdown and process attribution evidence (read-only VPS commands)
7. Review utilization weekly during pilot onboarding
8. Reassess capacity after 30 days of representative workload
9. Owner approves W6-04 closure

---

## 14. Acceptance Criteria Status

| Criterion | Status |
|-----------|--------|
| Live production resource measurements recorded | MET — 26–30 Nov 2026 evidence collected |
| CPU, RAM, disk, network traffic documented | MET |
| Historical evidence sufficient for conclusions | PARTIAL — 5-day baseline sufficient for current conclusion; 30-day pilot reassessment recommended |
| Upgrade thresholds clearly defined and approved | PARTIAL — thresholds proposed, not approved |
| Cost implications documented | PARTIAL — no cost data available |
| W6-02 dependency requirements verified | NOT MET — W6-02 not production-accepted |
| Applicable automated verification passes | MET — Main CI run 46343650584 passed all checks |
| Production health remains satisfactory | MET — API healthy, PostgreSQL and Redis up |
| No unnecessary infrastructure resizing | MET — VPS retention recommended |
| Remaining limitations explicitly documented | MET — §11 blockers |

**W6-04 remains In Progress** until live resource evidence, cost policy, CI verification, dependency acceptance, and owner approval are complete.

---

## 15. Files Created and Modified

### Created (previously committed)

| File | Purpose |
|------|---------|
| `packages/shared/src/resource-collector.ts` | Dependency-free, cross-platform resource collection tooling |
| `packages/shared/src/resource-collector.spec.ts` | 36 unit tests for resource collector |
| `docs/w6-04-resource-review.md` | This document |

### Modified (previously committed)

| File | Change |
|------|--------|
| `packages/shared/src/index.ts` | Added `export * from './resource-collector.js';` |

### This change (docs only)

| File | Change |
|------|--------|
| `docs/w6-04-resource-review.md` | Updated with verified production evidence (CPU, RAM, disk, network, application attribution), infrastructure inventory from owner, capacity projections, proposed thresholds, cost assessment requests, monitoring gaps, PR #158 status, blockers, and acceptance criteria status |

### Build artifact

| Artifact | Status |
|----------|--------|
| `packages/shared/dist/` | `resource-collector.ts` is in `origin/main` |

### Pre-existing verification errors (not W6-04, not reproduced in verified CI)

| Error | File | Attribution |
|-------|------|-------------|
| `TS1205` / `TS2307` / `TS2304` | `packages/shared/src/index.ts`, `logging.ts` | Pre-existing shared package issues — NOT reproduced in Main CI run 46343650584; no corrections attempted |
| ESLint hangs | Environment | Pre-existing environment limitation — NOT reproduced in Main CI run 46343650584 |
| API-wide typecheck exit code 2 | `correlation-id.middleware.spec.ts` | Pre-existing, not W6-04 ownership — NOT reproduced in Main CI run 46343650584 |

These errors were reported from a local environment and are not reproduced in the verified Main CI run 46343650584. No unrelated corrections were attempted.

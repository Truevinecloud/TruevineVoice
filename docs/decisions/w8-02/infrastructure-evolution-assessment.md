# W8-02 infrastructure evolution assessment

## Status and scope

| Field             | Value                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Task              | W8-02 — Go/no-go + V1 backlog                                                                                                             |
| Authorized status | **In Progress**                                                                                                                           |
| Assessment type   | Preliminary infrastructure decision support                                                                                               |
| Baseline          | Latest verified canonical `main` `97bd8790307e1286ec53133f0e5c73e9ccedf619`; active production `6a36014f381d83353f476f99942b071747afaffb` |
| Evidence cut-off  | 2026-11-30; live health probe at `2026-11-30T13:14:02.514Z`                                                                               |
| Specification     | §36 authoritative text unavailable; all thresholds below are recommendations only                                                         |

This assessment does not provision infrastructure, purchase services, run load tests, deploy, migrate, or modify production. It separates **observed measurements** from **proposed assessment triggers**. A threshold or trigger requires an assessment; it does not authorize automatic migration, provisioning or expenditure. Final infrastructure decisions must weigh reliability, cost, recovery, availability and operational requirements together, then receive Project Owner approval.

## Current verified architecture

| Component               | Current state                                                                                   | Evidence                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Hosting                 | Single Contabo VPS, production application root per runbook                                     | `docs/runbooks/production-deployment.md`; `docs/w6-04-resource-review.md` |
| Application             | Customer Next.js app, API, worker and admin app on the same host/process estate                 | `docs/runbooks/production-deployment.md`; PM2 references in W6-04         |
| Database                | Native PostgreSQL 18 on the VPS, loopback-only                                                  | `docs/w6-04-resource-review.md`; `docs/w6-03-restore-drill.md`            |
| Cache/queue             | Redis on the same VPS                                                                           | `docs/runbooks/production-deployment.md`; W6-02 docs                      |
| Web routing             | Nginx/TLS; customer URL `https://voice.truevinecloud.online/`; dedicated admin host             | `docs/runbooks/production-deployment.md`                                  |
| Active release          | `6a36014f381d83353f476f99942b071747afaffb`                                                      | Public `/health` at `13:14:02Z`; deployment `8160655713`                  |
| Latest `main`           | `97bd8790307e1286ec53133f0e5c73e9ccedf619`; CI green, no matching deployment evidence found     | GitHub commits/check-run/deployment APIs                                  |
| Audio storage           | PostgreSQL `BYTEA` default; S3 adapter opt-in/provisional                                       | `apps/api/src/audio/storage/storage-router.ts`; ADR 0021; RC1 matrix      |
| Object storage proposal | Self-hosted MinIO on the same VPS, loopback only, private bucket proposed                       | `infrastructure/minio/README.md`                                          |
| Backup storage          | Cloudflare R2 proposed; activation pending                                                      | ADR 0031; `docs/runbooks/production-backup-activation.md`                 |
| Separate staging        | No independent long-lived staging environment evidenced; disposable CI/private rehearsal exists | RC1, RBAC and restore rehearsal docs                                      |
| Managed PostgreSQL      | No managed database service evidenced                                                           | Current-main docs and infrastructure tree                                 |

## Observed measurements

Source: `docs/w6-04-resource-review.md`, status `In Progress — production evidence collected, acceptance pending`, observation period 2026-11-26 to 2026-11-30.

| Measurement         |      Observed value | Caution                                           |
| ------------------- | ------------------: | ------------------------------------------------- |
| vCPU                |                   4 | No maximum simultaneous call capacity established |
| RAM                 |      ~7.8 GiB total | No pilot peak workload established                |
| Disk                |       100 GiB total | Audio and backup growth not measured              |
| Root filesystem     |           ~29% used | Snapshot point, not growth trend                  |
| Host CPU            |    ~2%, peak 31.29% | Partial observation period                        |
| Host RAM            | ~17.1%, peak 26.12% | Partial observation period                        |
| PostgreSQL database |              ~11 MB | Small at observation time                         |
| Data directory      |             ~67 MiB | Small at observation time                         |

Missing evidence:

- Contabo plan name.
- Recurring cost.
- Currency.
- Traffic allowance.
- Audio asset count and total bytes.
- Backup size and duration trend.
- Production peak concurrent calls.
- Accepted RTO/RPO.
- Managed PostgreSQL and object-storage quotations.

These are recorded as missing; no values have been invented.

## A. Separate staging environment

### Current architecture and evidence

There is no independently verified long-lived staging environment. CI uses disposable infrastructure; runbooks describe disposable database rehearsals and private staging for restore verification. These are not a production-equivalent staging environment.

Relevant evidence:

- `.github/workflows/ci.yml` and disposable E2E suites.
- `docs/runbooks/rbac-001-staging-rehearsal.md` and `rbac-002-staging-verification.md`, which describe disposable database verification.
- `docs/w6-03-restore-drill.md`, which describes private staging restore verification.
- Current `main` CI failure and failed deployment of `c282baa...`, showing release-gate risk even with CI.
- Multiple active branches and agents, with no enforced PR approvals or required checks.

### Risks of retaining the current architecture

- Production may be used as the first real integration environment for migrations, provider callbacks and financial settlement.
- Migration rehearsal evidence may not match production state.
- Multiple agents can merge unreviewed changes due to governance gaps.
- A customer-facing regression would directly affect production users.
- Financial and telephony faults are hard to reproduce safely in production.

### Benefits of changing

- Isolated migration rehearsal against production-like schema and data shape.
- Provider callback and simulated billing tests without customer impact.
- Release-gate evidence that is separate from production.
- Better coordination for multiple agents.
- Safer rollback rehearsal.

### Cost considerations

- Additional VPS or equivalent environment cost is unknown.
- Current Contabo recurring cost is unavailable.
- No purchase or provisioning is authorized.

### Proposed assessment triggers — recommendations only

| Trigger ID | Measurable trigger                                                                                          | Measurement method                                                       | Observation period | Risk addressed                           | Responsible owner | Estimated cost implications                     | Migration requirements                                            | Rollback requirements                                                 | Required approval            |
| ---------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------ | ---------------------------------------- | ----------------- | ----------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------- |
| STG-T1     | More than two production deployment attempts in a rolling 30-day window fail after CI                       | Count GitHub deployment statuses with `failure`                          | 30 days            | Release regression and operational churn | Tech Lead/DevOps  | Additional host/env cost; amount unknown        | Recreate staging from pinned main; seed synthetic data only       | Remove staging release alias/environment; retain production untouched | Project Owner                |
| STG-T2     | Any reviewed migration cannot be rehearsed against a production-shaped dataset in disposable CI             | Migration rehearsal failure log or explicit “not representable” decision | Per release        | Schema/data migration failure            | Backend/DevOps    | Additional storage/compute                      | Provide sanitized schema/data shape and rehearsal runbook         | Drop staging copy; no production data retained                        | Tech Lead/DevOps             |
| STG-T3     | Any paid provider or financial flow is proposed for launch without a non-production integration target      | Release gate checklist                                                   | Per release        | Unsafe live provider/spend testing       | Product/Tech      | Provider sandbox cost may apply; amount unknown | Sandbox keys isolated from production; callback endpoint isolated | Disable sandbox credentials and routes                                | Project Owner/Platform Owner |
| STG-T4     | Required governance controls remain unenforced while release frequency is >1 production deployment per week | GitHub deployment count and ruleset evidence                             | 30 days            | Unreviewed regressions                   | Owner/Tech Lead   | Same as STG-T1                                  | Staging protection must be at least as strict as production       | Remove environment after owner decision                               | Project Owner                |
| STG-T5     | A controlled pilot is approved while W8-01 requires migration/provider rehearsal evidence signed separately | W8-01 gate text                                                          | Per launch         | Customer impact from regressions         | Tech Lead         | Same as STG-T1                                  | Formal staging acceptance record                                  | Archive acceptance record and retire staging                          | Project Owner                |

### Recommended timing

- **Now:** do not provision staging solely from low resource utilization. Instead, close governance/CI gates and define which activities require rehearsal evidence.
- **Before controlled pilot:** staging or an explicitly accepted production-equivalent rehearsal environment becomes necessary if migrations, provider callbacks or financial flows cannot be proved in disposable CI.
- **Before limited commercial launch:** a separate staging environment is recommended as a mandatory rehearsal target unless the Project Owner formally accepts a different control.

---

## B. Managed PostgreSQL

### Current architecture and evidence

Production uses native PostgreSQL 18 on the Contabo VPS. The observed database is small (~11 MB) and the data directory ~67 MiB. No CPU, RAM or connection-pressure evidence justifies an immediate move. Backup/RTO/RPO acceptance is unresolved, which is a governance and reliability gap but not by itself proof that managed PostgreSQL is required.

### Risks of retaining the current architecture

- Database and application share a single server failure domain.
- Backup activation and restore drill are not accepted.
- RTO/RPO are unavailable.
- Maintenance burden remains with the operations team.
- Financial data criticality increases as pilot spend appears.

### Benefits of changing

- Provider-managed backups, patching and high availability, depending on plan.
- Reduced operational maintenance.
- Clearer isolation between database and application processes.
- Potentially improved recovery evidence.

### Cost considerations

- No managed PostgreSQL quote is available.
- Current Contabo recurring cost is unavailable.
- Do not recommend migration solely from theoretical growth.

### Proposed assessment triggers — recommendations only

| Trigger ID | Measurable trigger                                                                                                                   | Measurement method                                   | Observation period | Risk addressed               | Responsible owner | Estimated cost implications  | Migration requirements                                     | Rollback requirements                                                           | Required approval |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------ | ---------------------------- | ----------------- | ---------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------- |
| DB-T1      | PostgreSQL database size exceeds 2 GiB or grows >20% per month for 3 consecutive months                                              | `pg_database_size` / backup size trend               | 3 months           | Capacity and backup duration | DevOps            | Managed plan cost unknown    | Dump/restore rehearsal; connection cutover; DNS/ENV update | Restore native PostgreSQL from final dump; keep old DB read-only until accepted | Project Owner     |
| DB-T2      | Sustained database CPU >60% or memory pressure causing >5 minutes/month of degraded health                                           | PM2/host/database metrics                            | 30 days            | Performance                  | DevOps            | Plan scaling cost unknown    | Query review before migration                              | Revert application config to native DB                                          | Tech Lead         |
| DB-T3      | Accepted RTO/RPO cannot be met with native backup/restore evidence                                                                   | Restore drill results against Section 31 requirement | Per drill          | Recovery failure             | DevOps/Product    | Managed backup cost unknown  | Define target RTO/RPO; prove provider capability           | Retain native backup until managed restore accepted                             | Project Owner     |
| DB-T4      | More than 100 active tenant organizations or >1,000 concurrent campaigns/requests require connection pooling beyond current capacity | Connection metrics and pool saturation               | 30 days            | Connection pressure          | Backend/DevOps    | Pool/plan cost unknown       | Add pooler; test tenant isolation                          | Remove pooler/cutover config                                                    | Tech Lead         |
| DB-T5      | Compliance or customer contract requires provider-managed encryption, audit or regional isolation not met locally                    | Contract/specification review                        | Per contract       | Compliance                   | Security/Product  | Compliance plan cost unknown | Security review and data residency decision                | Revert only if contract permits                                                 | Project Owner     |

### Recommended timing

- **Now:** maintain native PostgreSQL on the VPS. Record the recommendation as evidence-based but unaccepted because W6-04 is pending.
- **Before controlled pilot:** no managed migration solely from current evidence. Close backup/restore and RTO/RPO gaps first.
- **Before limited commercial launch:** reassess DB-T3 and DB-T5; financial data criticality and contract obligations may justify managed PostgreSQL even if resource use is low.

---

## C. Object storage

### Current architecture and evidence

Audio assets default to PostgreSQL `BYTEA` storage through the storage router. An S3 adapter and Polly adapter exist but are opt-in/provisional, with no live authenticated QA evidence. `infrastructure/minio/README.md` proposes self-hosted MinIO on the same Contabo VPS, loopback-only, with a private `truevine-voice-audio` bucket. It is not deployed.

Self-hosted MinIO on the same VPS must not be treated as independently managed object storage. It reduces application/database coupling but retains the same host failure domain unless backups and durability are separately proven.

### Risks of retaining the current architecture

- Database and backup size may grow as audio volume grows.
- PostgreSQL backup duration may increase.
- Playback performance under real usage is unmeasured.
- Tenant deletion/retention workflows are not accepted.
- Single-server failure affects MinIO if deployed on the VPS.

### Benefits of changing

- Separates audio bytes from the transactional database.
- Improves lifecycle and access-control options.
- Can reduce database backup size.
- Can support private, tenant-scoped object keys and signed access.

### Cost considerations

- Self-hosted MinIO: additional local disk and operational maintenance; no additional vendor charge evidenced.
- Independently managed S3-compatible storage: storage, request and egress costs unknown; no quote available.
- Current traffic allowance unavailable.

### Proposed assessment triggers — recommendations only

| Trigger ID | Measurable trigger                                                                                             | Measurement method                       | Observation period | Risk addressed            | Responsible owner | Estimated cost implications                         | Migration requirements                                              | Rollback requirements                                             | Required approval      |
| ---------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------ | ------------------------- | ----------------- | --------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------- |
| OBJ-T1     | Audio assets exceed 5 GiB total or database/backup size grows >20% per month for 3 months                      | Storage accounting and backup size trend | 3 months           | Backup growth/performance | DevOps/Backend    | Self-host disk cost or managed storage cost unknown | Copy objects, verify checksums, switch router with dual-read window | Route back to PostgreSQL while retaining copied objects           | Project Owner          |
| OBJ-T2     | Authenticated playback p95 latency exceeds 800 ms for 7 consecutive days under accepted measurement conditions | API/playback telemetry                   | 7 days             | Playback performance      | Backend/DevOps    | CDN/egress cost may apply                           | Signed URL/CDN design; tenant-scoped keys                           | Revert router and use PostgreSQL assets                           | Tech Lead              |
| OBJ-T3     | Backup duration exceeds the accepted backup window or restore drill misses RTO because of audio bytes          | Backup/restore timings                   | Per drill/30 days  | Recovery risk             | DevOps            | Managed storage may reduce backup size              | Exclude audio from DB backup; prove object backup versioning        | Restore audio from retained PostgreSQL copy during cutover window | Project Owner          |
| OBJ-T4     | A customer contract or authoritative specification requires object-storage durability or regional isolation    | Specification/contract review            | Per contract       | Durability/compliance     | Security/Product  | Managed provider cost unknown                       | Choose independently managed provider vs VPS MinIO                  | Contract-permitted return to PostgreSQL                           | Project Owner          |
| OBJ-T5     | Tenant deletion/retention cannot be proven with current filesystem/DB storage                                  | Retention drill evidence                 | Per release        | Data protection           | Product/Security  | Lifecycle policy cost unknown                       | Tenant-scoped keys and deletion job with audit                      | Keep duplicate PostgreSQL objects until deletion proof accepted   | Product Owner/Security |

### Recommended timing

- **Now:** keep PostgreSQL BYTEA default. Do not deploy MinIO to production without explicit approval.
- **Before controlled pilot:** reassess if audio upload volume or backup duration approaches OBJ-T1/OBJ-T3.
- **Before limited commercial launch:** require an accepted retention/deletion design. If durability obligations exceed a single VPS, prefer independently managed object storage over VPS-hosted MinIO.

## Summary recommendation

| Improvement        | Immediate recommendation                                                                   | Assessment point                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Separate staging   | Do not provision now; define mandatory rehearsal activities and enforce CI/approval gates. | Before controlled pilot if migration/provider/financial rehearsal cannot be proven in disposable CI; before commercial launch by default. |
| Managed PostgreSQL | No migration now; resource utilization is low and cost data missing.                       | When recovery requirements, growth or compliance triggers are met; the trigger starts assessment, not migration.                          |
| Object storage     | Keep PostgreSQL default; MinIO proposal remains unapproved and single-server.              | When measured growth, playback, backup duration, retention or durability triggers are met; the trigger starts assessment, not adoption.   |

Final decisions must document reliability, cost, recovery, availability and operational effects, compare them against the current VPS baseline, and obtain Project Owner approval. No infrastructure expenditure is authorized by this assessment. All proposed thresholds require Project Owner approval before becoming policy, and no threshold automatically requires migration or provisioning.

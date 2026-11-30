# W8-01 Production Readiness — evidence coverage matrix

Baseline: `b29bfbcf94484d8498feb1f0e258f830a6446df5` (current `origin/main`). Authoritative §37 is unavailable locally, so no §37 compliance claim is made. W8-02 material is preliminary advisory evidence only.

## Requirement matrix

| Requirement | Status | Evidence / implementation paths | Tests / verification commands | Deployment / production evidence | Outstanding acceptance |
|---|---|---|---|---|---|
| Operational runbooks | Partial | `docs/runbooks/README.md`, `docs/runbooks/production-deployment.md`, `docs/runbooks/production-backup-activation.md`, `docs/runbooks/postgres-redis-recovery.md`, `docs/runbooks/support-access-audit-alerting.md`; new W8-01 runbooks listed below | Manual procedure review; deployment and restore workflows | Docs integrated; no runbook acceptance evidence | Owner/DevOps execution evidence; missing runbooks for local reset, queue backlog, provider outage, ledger reconciliation, incident response |
| Security checklist | Partial / open | Governance evidence: `docs/governance/rc1-governance-recommendations.md`; W8-02 matrix: `docs/decisions/w8-02/mvp-readiness-evidence-matrix.md`; security harness: `infrastructure/scripts/verify-security-boundaries.mjs`, `infrastructure/scripts/run-security-tests.mjs`; CI: `.github/workflows/ci.yml` | `npm run test:security`, `npm run test:security:baseline`, `npm run verify:boundaries` | Harness integrated; governance controls not enforced as documented | Signed checklist; enforced branch protection and approvals; credential rotation; secret scanning |
| Backup and recovery | Implemented, not accepted | `infrastructure/backup/backup.sh`, `monitor-backup.sh`, `plan-retention.sh`, `restore.sh`; `.github/workflows/restore-integration.yml`; `docs/runbooks/production-backup-activation.md` | `npm run test:backup`, `npm run test:db-verify`, `npm run test:restore-integration` | CI restore integration passed historically; no production restore or activation evidence | Owner-approved activation, encrypted production backup, checksum, integrity, RTO/RPO evidence |
| Monitoring | Implemented, not accepted | `apps/api/src/health/health.controller.ts`, `apps/api/src/health/health.service.ts`, `apps/api/src/observability/observability.controller.ts`, `apps/api/src/observability/observability.service.ts`, `apps/worker/src/health/observability.service.ts`, `packages/shared/src/observability-config.ts` | `apps/api/test/health.e2e-spec.ts`, `apps/api/test/observability.e2e-spec.ts`, worker observability specs | Code integrated; no live alert delivery or accepted thresholds | Approved thresholds, recipients, synthetic alert acknowledgement, ingestion health evidence |
| Release tag | Evidence unavailable / possible gap | `.github/workflows/deploy.yml`; `.github/workflows/README.md`; no local tags (`git tag --list` returned none) | Exact-SHA CI and deployment workflow checks | Exact-SHA control integrated; no tag or tag approval found | Owner decision whether full SHA is sufficient; if not, approved immutable tag and deployment path |
| Rollback | Implemented, unit-tested, not accepted | `infrastructure/scripts/deploy.mjs`, `docs/runbooks/production-deployment.md`, `docs/release/rc1-deployment-plan.md`, `docs/release/rc1-migration-plan.md` | `infrastructure/scripts/deploy.spec.ts` | Rollback logic tested; no current-SHA production exercise | Prior READY SHA record, rollback rehearsal, explicit acknowledgement that SQL is not reversed |
| Pricing configuration | Blocked by approval | `packages/pricing/src/index.ts`, `apps/api/src/campaigns/campaigns.service.ts`, `apps/worker/src/reliability/dispatch-cost-policy.ts`, `apps/worker/src/campaigns/campaign-execution.module.ts` | `apps/api/src/campaigns/campaign-pricing.spec.ts` | Fail-closed code integrated; no approved tariff | Product/Finance tariff approval, effective dates, rounding policy, wallet caps |
| Release gate | Missing (unsigned) | `docs/decisions/w8-02/v1-backlog.md`, `docs/decisions/w8-02/go-no-go-decision-record.md`, `docs/decisions/w8-02/mvp-readiness-evidence-matrix.md`; new unsigned gate: `docs/release/w8-01/production-release-gate.md` | None can sign automatically | No signed gate found | Owner/Tech Lead signature for a named SHA and stage |

## Non-claims

- No production security, backup, monitoring, rollback, pricing or release acceptance is claimed.
- No release tag was created.
- No production deployment, migration, rollback, pricing change or billable operation was performed.
- W8-01 remains `In Progress`.

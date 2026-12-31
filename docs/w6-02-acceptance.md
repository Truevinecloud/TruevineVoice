# W6-02 Observability Acceptance Evidence

**Task:** W6-02 — Logs, metrics and alerts
**Branch:** `fix/w6-02-observability`
**Acceptance state:** Engineering verification, protected deployment and read-only production verification complete; live alert delivery remains deferred pending approved routing and a controlled synthetic delivery window.

## Scope

This change audits and hardens the existing observability implementation without
activating providers, calls, SMS, payments, wallet mutations or live alert
destinations. All regression fixtures are synthetic and all notification
delivery tests use an in-process `fetch` fake.

## Implemented and verified

| Area | Result | Evidence |
| --- | --- | --- |
| Alert lifecycle | Unavailable samples no longer recover firing alerts; recovery emits once and settles to `ok` on the next healthy sample. | `packages/shared/src/alert.ts`, `packages/shared/src/alert.spec.ts` |
| Wildcard alert rules | Provider samples use independent concrete tracker keys and expose `metricKey` to consumers and payloads. | `packages/shared/src/alert.ts`, `packages/shared/src/observability.spec.ts` |
| Restart behavior | Persisted firing/recovering trackers reconstruct the prior transition snapshot, preventing restart re-notification. | `packages/shared/src/observability.ts`, `packages/shared/src/observability.spec.ts` |
| Redis claims | Successful claims remain for the approved 30-second window; claim release is ownership-checked and failure-safe. | `packages/shared/src/alert-tracker-store.ts`, `packages/shared/src/observability.spec.ts`, `docs/w6-02-redis-coordination.md` |
| Collection freshness | The dashboard state timestamp remains tied to the latest completed collection, not each read. | `packages/shared/src/observability.ts`, `packages/shared/src/observability.spec.ts` |
| Structured logs | Alert fields are allowlisted, correlation IDs flow through `AsyncLocalStorage`, and unknown/secret fields remain redacted. Correlation-ID middleware is registered globally in `AuthModule` with validated incoming IDs, generated UUIDs, log-injection protection and response headers. | `packages/shared/src/logging.ts`, `packages/shared/src/logging.spec.ts`, `apps/api/src/middleware/correlation-id.middleware.ts`, `apps/api/src/auth/auth.module.ts`, `apps/api/test/health.e2e-spec.ts` |
| Notification payloads | Safe alert identity, concrete metric, values and thresholds are retained; recovery routing uses the severity that recovered. | `packages/shared/src/alert-notification.ts`, `packages/shared/src/alert-notification.spec.ts` |
| Configuration | Documented `OBSERVABILITY_*` destination names are accepted; invalid numeric threshold overrides do not produce `NaN`. | `packages/shared/src/observability-config.ts`, `packages/shared/src/observability-config.spec.ts` |
| Admin monitoring | Metric cards distinguish not-collected, unavailable and degraded readings; wildcard alert rows show the concrete metric. | `apps/admin/src/app/operations-dashboard.tsx` |
| Authorization/isolation | Existing platform metrics permission and tenant-isolation coverage remain in place. | `apps/api/src/observability/observability.controller.ts`, `apps/api/test/tenant-isolation.e2e-spec.ts` |

## Local verification

Commands run in the isolated worktree:

```text
npm ci --engine-strict=false                         PASS (npm peer warnings only)
npm run prisma:generate                             PASS
npm run build:packages                              PASS
npm run test --workspace @truevine/shared -- --run \
  src/alert.spec.ts src/observability.spec.ts src/logging.spec.ts \
  src/observability-config.spec.ts src/alert-notification.spec.ts
                                                     PASS — 5 files, 16 tests
npm run test --workspace @truevine/api -- --run \
  test/observability.e2e-spec.ts test/observability.integration-spec.ts \
  src/observability/observability.service.spec.ts \
  src/observability/observability.integration-gap.spec.ts \
  src/observability/observability.controller.spec.ts \
  src/middleware/correlation-id.middleware.spec.ts
                                                     PASS — 4 files, 22 tests
npm run test --workspace @truevine/worker -- --run \
  src/health/observability.service.spec.ts \
  src/health/observability.integration.spec.ts
                                                     PASS
npm run test --workspace @truevine/admin -- --run \
  src/app/operations-dashboard.spec.tsx \
  src/app/technical/technical-ui.spec.tsx \
  src/app/technical/technical-pages.spec.tsx
                                                     PASS — 3 files, 29 tests
npx eslint <changed observability files>              PASS
npm run typecheck --workspace @truevine/shared        PASS
npm run typecheck --workspace @truevine/api           PASS
npm run typecheck --workspace @truevine/worker        PASS
npm run typecheck --workspace @truevine/admin         PASS
```

## Final verification

```text
npm run lint
PASS

npm run typecheck
PASS — package builds and all workspace typechecks

npm run test
PASS — workspace suites and deployment checks; deployment checks reported
       25 files, 510 passed, 3 skipped. The skips are the repository's
       documented POSIX/Linux-only db-verify and backup runtime checks.

npm run build
PASS — package and application production builds

REDIS_URL=redis://localhost:56379 \
  npm run test --workspace @truevine/shared -- --run src/alert-tracker-store.redis.spec.ts
PASS — 1 file, 6 tests, disposable local Redis
```

`npm run infra:up` was attempted but could not bind its Redis port because the
repository's existing disposable `truevine-redis` container already owned
`127.0.0.1:56379`. No production infrastructure was touched; the final Redis
suite used that existing local container explicitly.

## Responsive Admin evidence

The Operations dashboard was reviewed at 320, 390, 768, 1024 and 1440px using
synthetic API responses. All five widths reported `scrollWidth === innerWidth`,
had no browser console errors, and rendered readable unavailable/degraded
labels plus concrete alert metrics (`queue.waiting` and
`host.memoryUsedPercent`). Screenshots are stored in the ignored local
artifact directory:

```text
artifacts/w6-02-admin-responsive/operations-320.png
artifacts/w6-02-admin-responsive/operations-390.png
artifacts/w6-02-admin-responsive/operations-768.png
artifacts/w6-02-admin-responsive/operations-1024.png
artifacts/w6-02-admin-responsive/operations-1440.png
```

The in-app browser also loaded `/admin` with the same synthetic fixture and
visibly confirmed the metrics cards, alert table, and narrow-layout labels.
No production account, provider, notification destination or mutation was
used.

## Hosted and production verification

- Targeted corrections for correlation-ID registration and fail-closed PM2
  `jlist --silent` parsing are prepared on `fix/w6-02-correlation-pm2` for the
  next authorized release: focused unit tests, the real-stack `/health`
  registration test and full local `lint`/`typecheck`/`test`/`build` passed.
  Production was not redeployed solely to repeat previous verification.
- PR [#376](https://github.com/Truevinecloud/TruevineVoice/pull/376) merged
  with release SHA
  `0bec9ba461281a0a2722518187fea71536e6a517`. Its hosted checks and the
  post-merge main CI run
  [52748835559](https://github.com/Truevinecloud/TruevineVoice/actions/runs/52748835559)
  passed.
- Read-only migration parity run
  [52750322034](https://github.com/Truevinecloud/TruevineVoice/actions/runs/52750322034)
  passed for that exact SHA: the 54-entry reviewed manifest matched disk, all
  54 migrations were applied, pending count was zero, and unresolved failures,
  unexpected migrations and checksum mismatches were all zero.
- Protected production deployment
  [52750519464](https://github.com/Truevinecloud/TruevineVoice/actions/runs/52750519464)
  succeeded on retry attempt 2. The deployment verifier recorded the exact
  release SHA and checked the managed web, Admin, API and worker processes.
  The first attempt stopped before activation when a cold PM2 daemon prefixed
  its JSON response with a startup banner; the immutable retry succeeded and
  no active release was changed by the failed attempt.
- Independent read-only HTTPS probes at `2026-12-30T12:44:04Z` returned 200
  for `/health`, the customer `/` route and the dedicated Admin `/admin`
  entry point. `/health` returned the exact release SHA, `environment:
  production`, PostgreSQL `up` and Redis `up`.

## Read-only production inspection

An authorized, bounded SSH inspection was performed on `2026-12-30` without
returning raw log lines, environment values or credentials:

- The existing PM2 files for the API and worker were inspected server-side over
  their last 300 lines. None were parseable structured JSON, none contained a
  `correlationId` field or `[REDACTED]` marker, and the sensitive-key keyword
  matches had no possible assigned sensitive values. This is an observation
  about the sampled runtime output, not evidence that the structured logger is
  wired on every production path.
- The production `.env` was mode `640`. All webhook and email alert destination
  variables were absent and `EMAIL_TRANSPORT=none`; no free alert route exists
  and no test notification was sent.
- A synthetic correlation-ID health probe on the deployed release returned
  HTTP 200 but no `X-Correlation-Id` response header, confirming the
  registration gap subsequently corrected in this branch.
- PM2 is version `7.1.2`; both `pm2 jlist --silent` and the normal `pm2 jlist`
  were valid after the daemon was warm and reported four managed processes.

The first deployment attempt's cold-daemon error (`Unexpected token 'P',
"[PM2] Spawn"... is not valid JSON`) was consistent with the earlier direct
`JSON.parse(pm2('jlist'))` calls in `infrastructure/scripts/deploy.mjs` and the
absence of `--silent`. It was therefore a cold-start robustness gap, not a
release-health failure. The immutable retry succeeded after the daemon was
warmed. This branch switches all PM2 process-list reads to `jlist --silent` and
strict array parsing, with fail-closed behavior for banners, malformed output
and nonzero exits. No redeployment was performed solely to repeat previous
verification; these corrections are prepared for the next authorized release.

## Deferred acceptance

- Live webhook/email delivery is not activated. It requires external routing
  configuration, secret custody, owner approval and a controlled synthetic
  delivery window.
- The sampled production PM2 output did not contain structured log records or
  correlation IDs. The registration fix is prepared but not yet deployed; the
  next authorized release should verify the header and structured output live.
- Real provider, payment, call, SMS and wallet behavior remains out of scope.

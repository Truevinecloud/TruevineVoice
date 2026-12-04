# W3-03 Campaign Builder — release verification (2026-11-29)

## Decision

**W3-03 remains `In Progress`.** The Campaign Builder preparation integration
is merged, hosted-verified and deployed to production. Unauthenticated live
checks confirm the exact release, API/dependency health, portal availability and
protected-route authorization. Authenticated functional acceptance — creating a
draft, selecting a real audience and audio, running preflight and reviewing the
result in a production account — has **not** been performed. Approved tariffs,
a spending cap and an approved voice/TTS provider also remain unavailable.

## Release identity

- Previous deployed baseline: `a7490a2614fa18723cfe711643dd16cfd55f4b7a`.
- Intermediate `main` baseline merged before implementation:
  `fe8d822ff0ddca7f833e1b898664c1f41dc4b961`.
- PR: [Truevinecloud/TruevineVoice#151](https://github.com/Truevinecloud/TruevineVoice/pull/151).
- PR head: `81bc3a615fc61ac4809c0cf223006ab526c996e6`.
- Merged `main` SHA: `f2fce6defd1a3d7f088bb8b4978752d5703639b7`.
- Protected deployment:
  [run 46275119080](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46275119080),
  job `141384520966`, completed successfully in **10m7s**.
- Verified release directory:
  `/var/www/TruevineVoice/releases/f2fce6defd1a3d7f088bb8b4978752d5703639b7-1795966450138`.
- Exactly one production deployment was dispatched for this SHA. The protected
  environment approval was applied through the existing gate; no protection
  rule was bypassed.

## Hosted verification (no local application tests were run)

| Check | Run | Result |
| --- | --- | --- |
| PR CI: lint/typecheck/Prisma, unit, e2e with disposable PostgreSQL/Redis, migration rehearsals and production build | [46273937564](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46273937564) | All jobs passed at PR head `81bc3a6`. Unit suites totaled 186 files/2577 tests plus an infrastructure backup runtime suite reporting `PASS (0 skipped)`. E2E reported 30 files/374 tests, Platform Owner bootstrap 1/39 + 1/12, signed QA rollout 1/3, and security remediation 30 files/374 tests. RBAC-007, RBAC-004 and W2-02 migration rehearsals passed. |
| Exact-merge `main` CI | [46274725131](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46274725131) | All four jobs passed at `f2fce6d`. |
| Protected production deployment | [46275119080](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46275119080) | SHA/CI/current-main gates passed; isolated release built and activated; verifier reported `Verified deployment f2fce6defd1a3d7f088bb8b4978752d5703639b7`. |

The first PR CI run (`46273417242`) failed on a TypeScript annotation in the new
unit-test helper. It was fixed in commit `81bc3a6`; no test was skipped,
weakened or suppressed. The subsequent PR CI and exact-main CI runs passed.

The deployment verifier checked all four PM2 processes (`truevine-web`,
`truevine-admin`, `truevine-api`, `truevine-worker`) for exactly one instance
each, correct release working directory, `status: online`, `APP_VERSION` equal
to the release SHA and at least 10 seconds of stable uptime
(`infrastructure/scripts/verify-deployment.mjs:202-229`, called from
`deploy.mjs`). It also checked internal web/admin/API HTTP surfaces, the public
customer web URL, the public API health endpoint and the terms proxy for HTTP
200 with the expected version and page markers. Admin is configured for
internal access only, so no public admin URL was used or opened.

## Live read-only evidence

Commands were issued with `curl.exe`/read-only HTTP GET and HEAD; no local
server, database, Redis, Docker process, login session, POST, provider call,
campaign execution or financial transaction was used.

1. `GET https://voice.truevinecloud.online/health` at `2026-11-29T15:36:37.098Z`
   returned HTTP 200:

   ```json
   {"status":"ok","service":"truevine-voice-api","version":"f2fce6defd1a3d7f088bb8b4978752d5703639b7","environment":"production","uptimeSeconds":132,"timestamp":"2026-11-29T15:36:37.098Z","dependencies":{"postgres":{"status":"up","latencyMs":64},"redis":{"status":"up","latencyMs":19}}}
   ```

   A later read-only GET at `2026-11-29T15:40:47.659Z` returned the same SHA
   with `uptimeSeconds: 383`, PostgreSQL `up` (28 ms) and Redis `up` (6 ms).
2. `HEAD http://voice.truevinecloud.online/health` → `301` to HTTPS;
   `HEAD https://voice.truevinecloud.online/health` → `200`.
3. Customer portal: `GET /` → `200`; `GET /sign-in` → `200`.
4. Admin portal: internal `http://127.0.0.1:3002/admin` was verified by the
   protected deployment job. The public path `GET /admin` returned `404`, which
   is the expected posture because admin is internal-only and was not published
   publicly for this release.
5. Protected customer routes with no session:
   - `GET /app/campaigns` → `307` to `/sign-in`.
   - `GET /app/audio` → `307` to `/sign-in`.
   - `GET /app/contacts` → `307` to `/sign-in`.
   - `GET /app/contact-groups` → `307` to `/sign-in`.
6. Unauthenticated API probes using a non-existent organization UUID:
   - `GET /api/organizations/<uuid>/campaigns` → `401`.
   - `GET /api/organizations/<uuid>/audio-assets` → `401`.
   - `GET /api/organizations/<uuid>/audio-assets/voices` → `401`.
   - `GET /api/organizations/<uuid>/contacts` → `401`.
   - `GET /api/organizations/<uuid>/contact-groups` → `401`.
7. `GET /api/auth/terms` → `200` (terms proxy previously deployed and checked
   by the deployment verifier).

No credentials were used, logged or stored. Optional supplementary probes of
unauthenticated billing/admin paths were not used as acceptance evidence; two
of those requests transiently failed with `curl (28)` from the local shell
while independent read-only health requests succeeded.

## Previously deployed functionality checked non-destructively

- **Contacts / CSV import and contact groups:** the production build lists
  `/app/contacts` and `/app/contact-groups`; unauthenticated page requests
  redirect to sign-in and their organization-scoped APIs return 401. No import
  or consent write was attempted.
- **Audio library, recording and TTS:** the production build lists `/app/audio`;
  unauthenticated audio asset and voice-list APIs return 401. The protected
  deployment verifier confirmed the API and worker processes run from the exact
  release. No recording, playback or TTS generation was attempted.
- **Pricing / W3-04 foundation:** compiled successfully in CI and deployment.
  No approved tariff, rate card or spending cap was activated. The fail-closed
  server path remains in force: draft/client data cannot supply rates or a cap,
  and no wallet or billing write was made.
- **Observability:** `/health` reports a request ID and both PostgreSQL and
  Redis as up; the terms proxy is available; the deployment verifier checked
  the configured HTTP surfaces and all managed processes. There is no public
  worker-health JSON endpoint; worker health is evidenced by the protected
  PM2 verifier and hosted worker tests.
- **Campaign Builder:** the production build lists `/app/campaigns`; the route
  redirects unauthenticated users to sign-in and the campaign API returns 401.
  The deployed preparation links and preflight audio-availability recheck were
  verified by hosted CI and the deployed build, not by authenticated production
  use.

## Deployment completion vs. authenticated functional acceptance

**Completed:** implementation merged, hosted CI green on PR head and exact
merge SHA, protected deployment succeeded, exact SHA live, API/PostgreSQL/Redis
healthy, worker process verified, customer portal available, admin available on
its internal path, and protected routes/Campaign Builder authorization intact.

**Not completed:** authenticated draft CRUD, audience selection with real
consent/suppression data, audio selection, schedule/retry entry, review and
preflight in a production account. No campaign was launched and no provider,
tariff, wallet or payment operation was activated.

## Outstanding acceptance requirements

1. An authorized synthetic production account/session with accepted terms for
   the customer-side Campaign Builder workflow.
2. Approved tariffs/rate card, signed pricing acceptance and an approved
   spending cap before any priced quote or execution.
3. An approved voice/TTS provider configuration and controlled validation of
   fail-closed provider responses.
4. Approved fixture organization identities for live tenant-isolation denial
   checks.
5. The established internal admin HTTPS path/credentials if platform-side
   acceptance is required; do not publish `/admin` publicly to work around it.

## Related documents

- `F:\TruevineVoice\Truevine_Voice_MVP_Workplan_v4.csv` — W3-03 row.
- `docs/truevinevoice-release-audit-2026-11-29.md` — task reconciliation.
- `docs/w3-02-release-verification-2026-11-29.md` — preceding release evidence.
- `docs/adr/0023-campaign-draft-preparation.md` — draft-only decision.

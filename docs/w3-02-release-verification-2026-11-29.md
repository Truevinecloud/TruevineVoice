# W3-02 recording and basic TTS — release verification (2026-11-29)

## Decision

**W3-02 remains `In Progress`.** The implementation, hosted CI, merge, protected
production deployment and unauthenticated live checks are complete. The task's
acceptance criterion — a recording or TTS asset being usable in a campaign —
has not been demonstrated live: no approved TTS provider configuration and no
authorized synthetic production account/session were available. The workplan
row and release audit retain `In Progress` rather than claiming Done.

## Release identity

- Baseline before this change: `82a98d70d4edfea8a2673878f490266d9fc34eff`.
- PR: [Truevinecloud/TruevineVoice#149](https://github.com/Truevinecloud/TruevineVoice/pull/149).
- Merged `main` SHA: `a7490a2614fa18723cfe711643dd16cfd55f4b7a`.
- PR head: `301a26ff53985e4d42839bdab5484e6bc0ba2b75`.
- Protected deployment: [run 46268594485](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46268594485), deployment ID `8145876889`, completed successfully in 7m46s.
- The active `main` ruleset requires zero approving PR reviews. The production
  environment's required-reviewer gate was satisfied through the documented
  `pending_deployments` approval endpoint, not by bypassing protection rules.
- Only one deployment was dispatched for this SHA.

## Hosted verification (no local application tests were run)

| Check | Run | Result |
| --- | --- | --- |
| PR CI: lint/typecheck/Prisma, unit, e2e with disposable PostgreSQL/Redis and migration rehearsals, production build | [46267680295](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46267680295) | All four jobs passed at PR head `301a26f`. |
| Exact-merge `main` CI | [46268149247](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46268149247) | All four jobs passed at `a7490a2`. |
| Protected production deployment | [46268594485](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46268594485) | SHA/CI/current-main gates passed; isolated release built and activated; `Verified deployment a7490a2614fa18723cfe711643dd16cfd55f4b7a; release /var/www/TruevineVoice/releases/a7490a2614fa18723cfe711643dd16cfd55f4b7a-1795960072494`. |
| Exact-main ruleset | `--merge` PR merge | `main` ruleset `AuthorisedCI/CD` was active; no approval review was required. |

The deployment's own verifier checks all four PM2 processes
(`truevine-web`, `truevine-admin`, `truevine-api`, `truevine-worker`) for one
instance each, correct release working directory, `status: online`,
`APP_VERSION` equal to the release SHA and at least 10 seconds of stable uptime
(`infrastructure/scripts/verify-deployment.mjs:202-229`, called from
`deploy.mjs:226-238`). There is no public worker-health JSON endpoint; worker
health is evidenced by that protected deployment verification plus the hosted
worker unit/integration tests.

## Live read-only evidence

Commands were issued from the checkout with `curl.exe`; no local server,
database, Redis or Docker process was started.

1. `curl.exe -sS -i --max-time 30 https://voice.truevinecloud.online/health`
   - HTTP 200 over HTTPS.
   - `status: ok`, `service: truevine-voice-api`,
     `version: a7490a2614fa18723cfe711643dd16cfd55f4b7a`,
     `environment: production`.
   - `dependencies.postgres.status: up` (365 ms),
     `dependencies.redis.status: up` (49 ms).
   A later repeat at `2026-11-29T13:54:58.489Z` returned the same version with
   `uptimeSeconds: 404`, PostgreSQL 49 ms and Redis 12 ms.
2. `curl.exe -sS -I --max-time 30 http://voice.truevinecloud.online/health`
   - HTTP 301 to `https://voice.truevinecloud.online/health`.
3. `curl.exe -sS -o NUL -w '%{http_code} %{redirect_url}' --max-time 30 https://voice.truevinecloud.online/app/audio`
   - HTTP 307 to `/sign-in`; the deployed web build lists `/app/audio` as a
     server-rendered route.
4. Same probe for `/app/campaigns`: HTTP 307 to `/sign-in`.
5. Unauthenticated API probes with a non-existent organization UUID:
   - `GET /api/organizations/<uuid>/audio-assets` → 401.
   - `GET /api/organizations/<uuid>/audio-assets/voices` → 401.
   - `GET /api/organizations/<uuid>/campaigns` → 401.
6. `curl.exe -sS -o NUL -w '%{http_code}' -L --max-time 30 https://voice.truevinecloud.online/`
   - HTTP 200.

No POST, paid operation, provider call, database write or production data read
was performed. No credentials were used, logged or stored.

## Deliberately not verified live

- Authenticated recording preview/save/discard, TTS generation/retry, playback
  and campaign audio selection. No authorized synthetic production account or
  session was available; `docs/production-test-account-inventory.json` records
  `executionAuthorized: false`.
- Tenant-isolation denial between two real organization IDs. The hosted e2e
  suite covers tenant isolation with disposable infrastructure; production
  cross-tenant probing requires approved fixture identities.
- Live TTS provider activation/fail-closed response. No provider was approved
  or configured for production. The code keeps provider access behind an
  interface and CI uses isolated fixtures only.
- Persisted audio bytes, quota and ledger/usage entries on production.

## Change history in this release

- `810a92d` — W3-02 recording preview/save/discard and TTS retry/new-request
  browser workflow, plus audio service/UI tests.
- `1bb0813` — merged the red W6-02 baseline from `main` into the PR, per the
  explicit decision to fix the baseline in this PR.
- `4d33309`, `916cec7`, `9abd0e9`, `881672c`, `9f80b02`, `a0c0a72`, `301a26f`
  — repaired observability build/lint/type/test contracts and alert-rule
  behavior so the merged baseline passed hosted CI. No test was skipped or
  weakened; the stalled-job fixture was aligned with the configured critical
  threshold and an additional warning-threshold test was added.
- `a7490a2` — merge of PR #149 into `main`.

## Related documents

- [November 30 production release and W3-01/W3-02 acceptance evidence](truevinevoice-release-audit-2026-11-30.md#pr-159-audio-library-modernization)
- [PR #162 responsive correction closure and original recording playback](truevinevoice-release-audit-2026-11-30.md#pr-162-mobile-heading-correction)

- `F:\TruevineVoice\Truevine_Voice_MVP_Workplan_v4.csv` — W3-02 row.
- `docs/truevinevoice-release-audit-2026-11-29.md` — task reconciliation.
- `docs/w3-02-progress-2026-10-24.md` — historical W3-02 implementation record.
- `docs/adr/0021-audio-assets-and-tts.md` — audio storage and TTS decisions.

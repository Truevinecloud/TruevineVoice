# FE-007 Recovery Checkpoint

## Current state (2026-12-18T12:45Z)
- Production deployed at `9a9674a` (PR #337) via workflow run `50274038266` (success); deployment record `8659972491` at SHA `9a9674a`.
- Main at `a1f81ac` (PR #344 merge). Contains:
  - PR #343 `d388549`: nginx `client_max_body_size 11m` on customer vhost (`infrastructure/nginx/voice.truevinecloud.online.conf`). NOT yet deployed to production — requires privileged root apply by VPS administrator.
  - PR #344 `dd5592a`: recording timer `startedAt` moved before `MediaRecorder.start()` in `apps/web/src/app/app/audio/audio-library.tsx`. NOT yet deployed to production — requires production deployment approval.
- Live QA tab was accessible (logged in as `owner@truevinecloud.online`) but browser disconnected during microphone permission dialog; reconnection pending.
- Org `9921d679-9394-4aae-9b24-9a518803edfb`; user `owner@truevinecloud.online`.
- Library at last check: 2 assets / 260.9 KiB / 0.51% of 50 MiB; all synthetic QA assets deleted.

## Completed
- Fix `b7ce269` (PR #337, deployed): safe `parseJson`/`parseApiError` in `apps/web/src/lib/api.ts`; non-JSON 413/500 rejected with actionable messages.
- Regression tests `apps/web/src/lib/api.spec.ts`: 4/4 pass (CI green).
- PR #337 merged; production deployment success; live build contains the fix.
- Prior live acceptance (pre-nginx-fix):
  - Non-JSON nginx 413: 1,573,154-byte `qa-1.5mib.wav` -> 413 `text/html` 578 bytes; UI error + retry verified; recording preserved.
  - 60s WebM 246,082 bytes saved (201); playback/seek/volume/mute/replay/reload verified; deleted -> 2 assets/260.9 KiB.
  - Upload modal 8,044-byte WAV -> 201; duplicate idempotency verified (same key -> same asset id).
  - Download direct fetch: 200 `audio/webm` 246,082 bytes; actual browser download not yet verified.
- CI runs for diagnostics workflows (#339, #340, #341, #342) all green; production environment approval used correctly.

## P0 fixes merged but NOT deployed (awaiting privileged apply + production approval)
- **nginx body limit**: `infrastructure/nginx/voice.truevinecloud.online.conf` now has `client_max_body_size 11m;`. Live vhost confirmed to have NO body limit (nginx default 1m) — this was the root cause of 1.5 MiB uploads getting HTTP 413. Apply path: `sudo cp` conf to `/etc/nginx/sites-available/voice.truevinecloud.online`, `sudo nginx -t`, `sudo systemctl reload nginx`. Deploy account has no passwordless sudo — VPS administrator must apply.
- **Timer accuracy**: `startedAt.current = Date.now()` moved before `instance.start()` so elapsed time aligns with audio capture start.

## CI results
- PR #343 (nginx): all checks SUCCESS (lint, typecheck, build, unit, e2e, all browser suites).
- PR #344 (timer): all checks SUCCESS (lint, typecheck, build, unit, e2e, all browser suites).
- Diagnostics workflow run 50291506525: SUCCESS; confirmed live vhost config, no `client_max_body_size`, no sudo for deploy account, API TLS cert is for `voice.truevinecloud.online` only (api host mismatch is by design — API accessed only via same-origin nginx proxy).

## TLS finding (not a defect)
- `api.truevinecloud.online` cert is for `voice.truevinecloud.online` only; direct TLS to api host fails `SEC_E_WRONG_PRINCIPAL`. Expected: API is reachable only through same-origin proxy `https://voice.truevinecloud.online/api/*` → `127.0.0.1:3000` → API on `3001`. Web app's `browserApiUrl` uses same-origin URLs. No fix needed.

## Pending acceptance work (requires browser reconnection)
- Recording, pause, resume, preview verification (with timer accuracy fix)
- Microphone failure states (denied/not-found/unsupported/insecure)
- Recording preservation and retry after failed save
- Responsive UI across 10 viewport widths; desktop/tablet/mobile screenshots
- Actual browser download verification (page.waitForEvent('download') unsupported — need alternative)
- RBAC, tenant isolation, audit evidence (no limited-role account available)
- Exact storage quota reconciliation (org at 0.51% — JSON quota 413 not live-triggerable)
- Repeat 1.5 MiB upload after nginx apply is confirmed

## Recovery
- Worktree clean except untracked `.fe-007-acceptance/`.
- Both P0 fixes merged to main; no uncommitted source changes.
- Production deployment of merged fixes requires user approval via protected production environment.
- Do not start FE-008; do not mark FE-007 Done until final acceptance passes.

## 2026-12-18 16:23 UTC � Codex takeover, production upload gate
Supersedes earlier pending nginx note. Owner applied 11m. No infrastructure edits.
Production /health HTTP 200 at 16:23:20Z version 9a9674afcb43fd26f6cddca64628ff078d1f3d31, postgres and redis up.
Main ea87744578bb2524131cf32d0e9ec8b8d28f5548, CI 50331718846 and audio 50331718682 green. Deployment requires owner authorization.
Preserve pre-existing unstaged api.ts and api.spec.ts changes and untracked .fe-007-acceptance. Chrome tab 770510972.
All three WAV uploads POST recordings 201, library GET 200, Ready 5/5. Baseline 2 files 267208 bytes.
- 77ce03a4-dcf0-4fb3-ac03-d1a71fdbe583 1572864 bytes 32767 ms total 1840072
- 6fa23caf-1fdb-4722-a4a3-e35c0ee1b106 5242880 bytes 109226 ms total 7082952
- 6098988f-2bbe-4042-807e-ca92080b7243 10485760 bytes 218452 ms total 17568712
10485762-byte and 301s (9632044-byte) clips rejected in UI. No deletions. Live synthetic five-minute recorder test underway. In progress.

## Recorder milestone 2026-12-18, production 9a9674a
Chrome played all 3 WAVs. Synthetic Web Audio stream confirmed in main world after cancelling an unverified microphone attempt without saving. Native MediaRecorder auto-stop decoded 300s, stored 299931ms, 4830599 bytes, 863046e7-c076-4e19-aad3-5d58902f51db. Track inactive. Paused 30s test decoded 30s, stored 29942ms, 483296 bytes, 8b784323-a20b-46d2-ba88-775472122652. Quota 7 files 22882607 bytes. Preview seek, replay, mute, discard/keep, simulated network error and retry exercised. Double retry dispatched two 201s, one asset. Timer advanced during pause and floored totals showed 4:59 and 0:29. Missing actions CSS and unstyled Stop/Save. Fix pending. Ten recording widths checked for overflow, PNGs local under .fe-007-acceptance.

## Production recordings complete on 9a9674a, release retest pending
- 71d93e72-e72f-4236-bd82-d3e68a0afdb5 1932394 bytes 119932ms decoded 120s, total 24815001.
- a1a05d8f-fb97-4d11-b02f-096d037bcbc4 965362 bytes 59882ms decoded 59.94s, total 25780363.
All four microphone streams inactive. Refresh confirmed all descriptions and names and 9 Ready. Browser download FE007-Mic-30.weba 483296 bytes SHA256 da14b8db218fba758e7c890d633536bd54c0689ee623a5af84caf5d7b73d520c matched HTTP 200 body decoded to 30s. No customer or synthetic assets deleted. Simulated denial correct, recorder error wrongly presented as denial. PR #346 covers timing, actions, duplicate submissions and error handling. Local npm test --workspace apps/web -- audio-library.spec.tsx blocked at Rolldown startup. Hosted CI mandatory. Protected owner authorization and live audit evidence outstanding. NO-GO.
Mobile capture showed vertically wrapped timer. PR #346 reserves a single line and adds ten hosted recording width assertions and 390/768/1440 screenshots. Await latest hosted checks.
Hosted audio run 50339917704 passed ten recording widths. Downloaded recorder PNGs under .fe-007-acceptance/hosted-50339917704/audio-library-browser-screenshots. Unit tests passed 50339917841. Corrected browser globals lint failure using timer.ownerDocument. Recheck PR #346 gates before merge.
PR #346 merged normally at 75a92e6d561c6e4e30eac0626956516d9b4608c0 after 9 green checks including 50340732738 and 50340732930. Await exact-main CI and owner production authorization. Production 9a9674afcb43fd26f6cddca64628ff078d1f3d31 remains behind. Retest corrected UI, timer, errors and rapid retry after deployment. NO-GO.
Main SHA 75a92e6d561c6e4e30eac0626956516d9b4608c0 verified green after merge: CI 50341666562, audio 50341666534, role switch 50341666580, auth 50341666554, admin 50341666496. Last deployment 50274038266. Exact release authorization pending before workflow dispatch.

## 2026-12-19 � production deployment #251 verified
Owner approved protected run 50424495428. GitHub reports success and logs verified release 75a92e6d561c6e4e30eac0626956516d9b4608c0 at 01:40:48 UTC. No redispatch. deploy.mjs verifies HTTP and PM2 web/admin/api/worker against the selected release. At 01:44:13 UTC production /health 200 version matched, status ok, uptime 210s, PostgreSQL up 26ms, Redis up 6ms. Root and /api/auth/terms 200. No startup failure observed in deployment checks.
Compared 9a9674a..75a92e6. No Prisma/SQL changes or deployment activation changes. BILL-004 changes pricing, settlement and callback handlers, no new worker entrypoint. W1-10 adds preparation scripts and opt-in host commands. No financial or backup activation observed in deployment evidence. Independent runtime event history unverified.
Live customer session expired after loading new release. GET /api/me and organization audio library both 401, library error unauthenticated. Owner sign-in required. Browser tab 770510972. Handoff tool unavailable. No deletion. Preserve original two assets and restrict cleanup to seven checkpoint IDs. NO-GO until authenticated live retests, server limits, role/tenant/audit checks and reconciliation pass.

## 2026-12-19 live acceptance after sign-in
See FE-007-ACCEPTANCE.md. Customer API 200. All six UI corrections exercised, ten widths checked, server limits 413 and 400. Double retry verified with intercepted network sends. Successful persistence evidence carried forward. Six authorized synthetic IDs deleted via API. 60s QA ID already missing (404). Two originals unchanged by content and metadata hashes, quota 267208 bytes. Admin 403, host backup journals unavailable. NO-GO for closure. Do not repeat deletion or deployment.

## 2026-12-19 03:04 UTC � final retry passed
One additional authorized synthetic asset 1a3a8e96-4ced-4f0d-9142-94b977007708 created once on retry, verified, downloaded and deleted. See FE-007-ACCEPTANCE.md for evidence. Baseline restored, originals unchanged. Do not repeat. Current admin /admin URL reaches separate sign-in. Platform audit, settlement/provider and backup journal evidence remain external gates. Workplan In Progress. Preserve inherited API edits.

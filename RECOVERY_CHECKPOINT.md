# FE-007 Recovery Checkpoint

## Current state (2026-12-18T10:58Z)
- Production deployed at `9a9674a` (PR #337 merge of fix `b7ce269`) via workflow run `50274038266` (success, updated 2026-12-18T10:23:35Z); deployment record `8659972491` at SHA `9a9674a`.
- Work branch `fix/fe-007-discard` at `b7ce269`; PR #337 merged at `9a9674a` on `origin/main` (mergedAt 2026-12-18T10:07:54Z); all CI checks green.
- Live QA tab `770510216`; org `9921d679-9394-4aae-9b24-9a518803edfb`; user `owner@truevinecloud.online`.
- Library restored to 2 assets / 267,208 bytes (260.9 KiB) / 0.51% of 50 MiB; all synthetic QA assets deleted.

## Completed
- Fix `b7ce269`: safe `parseJson`/`parseApiError` in `apps/web/src/lib/api.ts`; `request()`/`upload()` reject non-JSON 413/500 with actionable messages; 2xx invalid JSON rejects instead of resolving `undefined`.
- Regression tests `apps/web/src/lib/api.spec.ts`: non-JSON 413, JSON `audio_quota_exceeded` 413, non-JSON 500, `upload()` rejection on non-JSON 413. Earlier local run: 4/4 pass.
- PR #337 merged; all CI checks successful; production deployment success; live build contains the fix.
- Live acceptance:
  - Non-JSON nginx 413: 1,573,154-byte `qa-1.5mib.wav` -> 413 `text/html` 578 bytes; idempotency `430d8d0c-...`; retry same key -> same 413; UI shows "The file is too large for the server. Record a shorter audio or choose a smaller file."; recording preserved with Retry save/Re-record/Discard; no stuck Saving.
  - 60s WebM 246,082 bytes saved (201); playback duration 59.880601, seek 30.438779, volume 0.5, mute/replay; reload persisted; details dialog metadata; content URL 200 audio/webm 246,082; deleted -> 2 assets/260.9 KiB; toast "qa-60s.webm deleted."
  - Upload modal/file handling: 8,044-byte 0.5s WAV selected; Save -> 201 asset `8784a421-...`; library refresh; cleanup deleted `8784a421-...` and earlier duplicate `3c48f427-...` -> 2 assets.
  - Duplicate prevention: same idempotency key + same 600ms WebM -> first 201 id `98c969e5-...`; second 201 same id (idempotent replay); deleted -> 2 assets.
  - Quota cleanup: 2 assets, 267,208 bytes, 0.51%; no QA data remains.

## Findings / warnings
- Production nginx/proxy returns HTML 413 around ~1.1 MiB, while API/UI limits are 10 MiB. A 1.5 MiB file and a default-bitrate ~60s UI recording can hit this proxy limit. The fix makes the error clear and retryable; size logic was not changed.
- JSON quota 413 (`audio_quota_exceeded`) was not live-triggered: the org is at 0.51% of 50 MiB; triggering it would require filling quota or changing production config. Unit test covers the JSON 413 path; `page.route` interception is unsupported.
- RBAC live limited-role: no limited-role account. Server guards `audio:create`/`audio:delete`/`audio:update` (`audio.controller.ts:62-66`, `:168-171`) and UI gating `canCreate/canDelete/canUpdate` (`audio-library.tsx:1273`, `page.tsx:28-30`) verified in code; no live forbidden test.
- Audit live inspection: no customer audit UI/API access. Code writes `audio.asset.created` and `audio.asset.deleted` in the same DB transaction (`prisma-audio.store.ts:207-233`, `:445-455`); code evidence only.
- Pause/resume UI works (Paused/Resume); blob duration includes stop-click latency, so timer vs blob duration differences are not a clear defect.
- `/api/health` is not proxied by the web app; API host TLS fails `SEC_E_WRONG_PRINCIPAL`; deployment/build evidence used instead.

## Verification evidence
- PR #337: MERGED, mergeCommit `9a9674a...`, mergedAt 2026-12-18T10:07:54Z; all CI checks SUCCESS.
- Deployment run `50274038266`: success, headSha `9a9674a...`, updatedAt 2026-12-18T10:23:35Z; deployment `8659972491` at the same SHA, created 10:14:53Z, updated 10:23:35Z.
- Live build ID `FBqBD4tThzvl42wVv8VpM`; fix strings present in served chunks.
- `api.spec.ts` earlier local run 4/4. Current sandbox Vitest startup fails: missing rolldown native binding (`@rolldown/binding-wasm32-wasi`); environment issue, not a code failure. CI unit-test check is green.
- Upload modal network capture: POST 201, asset `8784a421-...`, byteSize 8044, durationMs 500; cleanup.
- Duplicate capture: first/second 201, same id `98c969e5-...`, byteSize 10922, durationMs 600; cleanup.
- 60s capture: save 201, 246,082-byte WebM; playback/seek/volume/refresh verified; deleted for cleanup.

## Recovery
- Worktree clean except untracked `.fe-007-acceptance/` (QA artifacts/screenshots; not committed). Checkpoint update is the only new commit on `fix/fe-007-discard`.
- Fix is merged/deployed; no uncommitted source changes.
- No source changes after the deployed merge; checkpoint/docs only.
- Next: optional separate follow-up for the nginx/proxy body limit vs 10 MiB API/UI limit; live RBAC/audit only if a limited-role account/audit access becomes available. No further FE-007 code work is required for the hang fix.
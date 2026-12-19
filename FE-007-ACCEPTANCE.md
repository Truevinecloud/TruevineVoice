# FE-007 production acceptance | 19 December 2026

**NO-GO for closure.** Release 75a92e6d561c6e4e30eac0626956516d9b4608c0 is live. Production audit and backup event evidence remain outstanding.

[Deployment 251](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50424495428) succeeded after owner approval. [Main CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50341666562) and [audio regression](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50341666534) passed. Previous checkpoint 3c44d79 records HTTP and process checks. No further deployment or code changes.

## Live results

- GET /api/me, organization audio assets and quota returned 200. Owner membership includes audio read, create, update and delete. Prior signed-out checks returned 401. An unassigned random organization returned 403 for list and for a known QA content ID. No second customer account used.
- Synthetic Web Audio input through native MediaRecorder. Timer held at 0:05 during pause and advanced after resume. The stored 299931 ms clip displayed 5:00 in both list and player and playback advanced to 0.589 s. Prior full capture decoded to 300 seconds.
- Injected recorder error displayed “Recording was interrupted. Start a new recording.” Both synthetic tracks became inactive. A fresh 6.78 s preview played, sought, changed volume to 0.9, muted to 0 and replayed from 0.055 s. Name and description survived the simulated save failure. Discard required confirmation.
- A scoped browser network fault intercepted both the original send and retry. Two same-turn Retry clicks produced one additional XMLHttpRequest.send call (1 to 2 total). No extra asset created. Successful retry, HTTP 201, Ready, metadata persistence and downloaded 30 s file integrity are prior release evidence in the checkpoint. The separately authorized persistence test below supersedes this initial simulation.
- Direct multipart WAV submissions bypassed client validation. 10485762 bytes returned JSON 413 File too large. 9632044 bytes at 301 s returned 400 invalid_audio, Audio must be five minutes or shorter. First large request timed out in the browser tool, so quota was checked and rejection verified on repeat. Prior 10485760-byte upload returned 201. Application JSON rejection above 10 MiB is consistent with nginx 11m.
- All live widths 320, 375, 390, 480, 768, 900, 1024, 1280, 1440 and 1920 showed one timer line, zero dialog horizontal overflow, no overlapping or offscreen buttons, minimum height 44 px and action gap 8 px. At 320 x 510 the retry dialog had a 291 px scrolling area for 1110 px of content. Local authenticated screenshots are .fe-007-acceptance/live-390.png, live-768.png and live-1440.png. They are excluded from Git.

## Cleanup and integrity

The 60 s QA asset a1a05d8f-fb97-4d11-b02f-096d037bcbc4 was absent on entry (content 404). Its 965362 bytes explain the difference from the previous 25780363 bytes. Actor and cause are unverified. No delete sent for that ID. Each remaining ID, name, size, duration, creation window, recording description where applicable and zero campaign count were verified immediately before its application DELETE. Each returned 200.

| ID | Name | Bytes | Stored ms |
|---|---|---:|---:|
| 71d93e72-e72f-4236-bd82-d3e68a0afdb5 | FE007-Mic-120 | 1932394 | 119932 |
| 8b784323-a20b-46d2-ba88-775472122652 | FE007-Mic-30 | 483296 | 29942 |
| 863046e7-c076-4e19-aad3-5d58902f51db | FE007-Mic-300 | 4830599 | 299931 |
| 6098988f-2bbe-4042-807e-ca92080b7243 | FE007-QA-10485760.wav | 10485760 | 218452 |
| 6fa23caf-1fdb-4722-a4a3-e35c0ee1b106 | FE007-QA-5242880.wav | 5242880 | 109226 |
| 77ce03a4-dcf0-4fb3-ac03-d1a71fdbe583 | FE007-QA-1572864.wav | 1572864 | 32767 |

24815001 minus 24547793 equals 267208 bytes. Reload and quota confirmed two Ready assets. Original sizes 118148 and 149060, campaign counts 0 and 4. SHA-256 matched before and after for both file bytes and serialized metadata. No historical audit records edited.

## Evidence limits

Customer wallet transaction history from 2026-12-19T01:32:30Z returned 200, zero entries and no next cursor. This covers only the owner organization. No backup activation workflow appeared in the reviewed Actions history. The host service and timer journals are unavailable. Customer has no platform role. The admin root previously returned 403. The supplied /admin route now loads a separate platform sign-in form. No bypass attempted. An authorized audit export is required to verify audio creation/deletion events, the prior removal and broader financial activity. Host backup and freshness service history is needed to confirm actual runs. Keep workplan In Progress.

## Authorized production retry | 19 December 2026 UTC

The new test passed on deployment 251. The two original assets and metadata matched the previous baseline before and after this test. Synthetic microphone input through the production recorder produced a 128774-byte WebM. A one-shot network error prevented the initial send. The UI retained the preview, name and description. Quota stayed at 267208 bytes. With normal connectivity restored, two same-turn retry clicks generated exactly one network POST (201). Exactly one new asset appeared.

- Asset 1a3a8e96-4ced-4f0d-9142-94b977007708 created at 03:04:13.697Z in organization 9921d679-9394-4aae-9b24-9a518803edfb.
- Name FE007-QA-Retry-20261219-030336 and description “Synthetic microphone retry acceptance 251 / 030336 UTC” survived reload. Three Ready assets, 395982 bytes. Playback advanced to 0.667 s. Stored duration 7921 ms, decoded 7.98 s.
- Preview, HTTP 200 content and Chrome download FE007-QA-Retry-20261219-030336.weba matched SHA-256 7e7e5d26bbbb82d17527a7e2bc5b30b48f5eec2392241dbdaf108900c665eea5.
- Verified ID, creation time, source, name, description, size, duration and zero campaign dependencies immediately before application DELETE. HTTP 200 response dated 03:04:43Z, subsequent content GET 404. Final quota 395982 minus 128774 equals 267208 bytes and two assets. No other deletion. These response times do not establish the audit actor.

## Role evidence

Deployed packages/auth/src/permissions.ts and apps/api/src/audio/audio.controller.ts assign recording and upload to audio:create and playback to audio:read. The hosted permissions suite and audio.http.spec.ts cover role grants, Campaign Manager creation and playback, Billing and Viewer creation denial, and foreign-tenant rejection. No roles or accounts changed.

| Role | Record/upload | Playback | Update | Delete | Evidence |
|---|---|---|---|---|---|
| Owner | Yes | Yes | Yes | Yes | Live grants, live creation/playback/deletion, update grant only |
| Admin | Yes | Yes | Yes | Yes | Policy and hosted suite |
| Campaign Manager | Yes | Yes | Yes | Yes | Policy and hosted suite |
| Viewer | No | Yes | No | No | Policy and hosted suite |
| Billing | No | No | No | No | Policy and hosted suite |

At 03:04:51Z customer wallet history since 01:32:30Z returned HTTP 200 with zero entries and no further page. At 03:04:52Z /health confirmed the deployed SHA, production status ok, uptime 5048 seconds, PostgreSQL up 40 ms and Redis up 39 ms. Platform provider and settlement history, platform audit rows including a1a05d8f-fb97-4d11-b02f-096d037bcbc4, and backup host journals still require authorized read access.

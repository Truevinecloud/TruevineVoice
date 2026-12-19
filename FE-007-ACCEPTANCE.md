# FE-007 production acceptance | 19 December 2026

**NO-GO for closure.** Release 75a92e6d561c6e4e30eac0626956516d9b4608c0 is live. Production audit and backup event evidence remain outstanding.

[Deployment 251](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50424495428) succeeded after owner approval. [Main CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50341666562) and [audio regression](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50341666534) passed. Previous checkpoint 3c44d79 records HTTP and process checks. No further deployment or code changes.

## Live results

- GET /api/me, organization audio assets and quota returned 200. Owner membership includes audio read, create, update and delete. Prior signed-out checks returned 401. An unassigned random organization returned 403 for list and for a known QA content ID. No second customer account used.
- Synthetic Web Audio input through native MediaRecorder. Timer held at 0:05 during pause and advanced after resume. The stored 299931 ms clip displayed 5:00 in both list and player and playback advanced to 0.589 s. Prior full capture decoded to 300 seconds.
- Injected recorder error displayed “Recording was interrupted. Start a new recording.” Both synthetic tracks became inactive. A fresh 6.78 s preview played, sought, changed volume to 0.9, muted to 0 and replayed from 0.055 s. Name and description survived the simulated save failure. Discard required confirmation.
- A scoped browser network fault intercepted both the original send and retry. Two same-turn Retry clicks produced one additional XMLHttpRequest.send call (1 to 2 total). No extra asset created. Successful retry, HTTP 201, Ready, metadata persistence and downloaded 30 s file integrity are prior release evidence in the checkpoint. A successful post-release retry to storage was not repeated under the seven-ID cleanup restriction.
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

Customer wallet transaction history from 2026-12-19T01:32:30Z returned 200, zero entries and no next cursor. This covers only the owner organization. No backup activation workflow appeared in the reviewed Actions history. The host service and timer journals are unavailable. Customer has no platform role. Admin site refused access (403). No bypass attempted. An authorized audit export is required to verify audio creation/deletion events, the prior removal and broader financial activity. Host backup and freshness service history is needed to confirm actual runs. Keep workplan In Progress.

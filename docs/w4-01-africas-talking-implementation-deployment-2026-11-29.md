# W4-01 Africa's Talking — implementation and deployment evidence (2026-11-29)

## Decision

**W4-01 remains `In Progress`.** The complete independent engineering scope is
implemented, hosted-verified, merged and deployed. The authoritative workplan
acceptance criterion, **“Controlled real call initiated”**, is still unmet.
No live provider credential, provider-issued voice number, approved recipient,
written charge approval or one-call authorization was supplied, and no real
call was initiated.

This document supersedes the earlier audit-only
[release verification](./w4-01-africas-talking-release-verification-2026-11-29.md),
which correctly described the already-deployed foundation but predates this
implementation. No §14 compliance claim is made because the standalone
Section 14 specification was not available.

## Release identity

- Base production SHA: `f2fce6defd1a3d7f088bb8b4978752d5703639b7`.
- Implementation branch: `feat/w4-01-africas-talking-completion`.
- Commits:
  - `fdc87f2` — implementation.
  - `5d98422` — hosted CI fixes: fetch type shadowing, Admin effect state reset,
    diagnostics test harness and route metadata expectation.
  - `d8e0274` — Admin effect asynchronous state update fix.
  - `7b4f344` — portable fetch parameter type in worker test.
- Pull request: [#154](https://github.com/Truevinecloud/TruevineVoice/pull/154),
  squash-merged at `2026-11-29T18:12:24Z`.
- Exact merge/deployment SHA:
  `d8520a9ac73333b6726f1f179c086db422c19dfd`.

## Implemented scope

- Platform Owner activation and deactivation require explicit
  `PLATFORM_OWNER_ACTIVATION` authorization, a decryptable encrypted credential,
  successful read-only connection verification, a valid E.164 voice number, the
  production activation gate, the emergency stop being off and correct
  environment binding. Writes are transactional and emit sanitized audit events.
- Credential rotation and re-encryption are write-only, reject identical keys,
  retain a previous key only for re-encryption, record only a key fingerprint,
  and fail closed when configuration is missing or invalid.
- Configuration history is sanitized and environment-filtered. Stored-fact
  readiness is exposed through the Admin UI and technical diagnostics without
  making a live provider call.
- Worker runtime dispatch reads stored configuration only when explicitly
  enabled. Production campaign execution remains hard-disabled by the unchanged
  execution-mode gate. Legacy `AT_*` fake dispatch remains the inert default.
- Shared AES-256-GCM credential primitives live in `@truevine/telephony`. The
  envelope is byte-compatible with existing stored credentials (`v1`, base64url
  `iv`/`tag`/`ciphertext`, AAD `africas-talking:voice:v1:<environment>`), so no
  credential-data migration was required.
- Admin proxy allowlist, typed confirmation UI, CSS and page tests were added.
- `.env.example`, README, ADR index, two new ADRs, the first-controlled-call
  runbook and the production deployment runbook were updated.
- Africa's Talking callback ingress remains off. No callback signature contract
  was invented.

## Hosted CI

No local application test command was run. All verification ran in GitHub
Actions with disposable PostgreSQL and Redis.

| Run | Purpose | Result |
| --- | --- | --- |
| [46291340979](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46291340979) | Initial PR run | E2E passed; build, lint/typecheck and unit tests failed on genuine defects |
| [46292179313](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46292179313) | First fix set | Build, unit and E2E passed; lint/typecheck failed |
| [46292712483](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46292712483) | Admin effect fix | Lint passed; typecheck failed on a DOM-only test type |
| [46293112526](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46293112526) | Final PR run | All four jobs passed |
| [46293894326](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46293894326) | Exact `main` merge SHA | All four jobs passed |

Final exact-main unit-test totals: **188 test files, 2,652 tests passed**.
The E2E job passed migration rehearsals, Platform Owner bootstrap, QA Owner
recovery, signed rollout and security remediation tests with disposable
infrastructure. The production build passed. Lint, typecheck and Prisma
validation passed.

No test was skipped, weakened, commented out or deleted to obtain a green run.
The initial failures were corrected in application/test code.

## Protected deployment

- Workflow: [46294277296](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46294277296).
- Inputs: `release_sha=d8520a9ac73333b6726f1f179c086db422c19dfd`,
  `authorize_production=true`.
- `DEPLOYMENT_READY == 'true'`, the SHA was validated as 40 lowercase hex
  characters, CI on that exact SHA was asserted successful, and `main` still
  pointed to that SHA.
- Deployment succeeded in 7m54s and reported:
  `Verified deployment d8520a9ac73333b6726f1f179c086db422c19dfd; release /var/www/TruevineVoice/releases/d8520a9ac73333b6726f1f179c086db422c19dfd-1795976768532`.
- PM2 process list was saved successfully. The workflow completed without a
  manual approval remaining pending.

## Live verification

At `2026-11-29T18:27:46.939Z`, `GET /health` returned HTTP 200 with:

```json
{
  "status": "ok",
  "service": "truevine-voice-api",
  "version": "d8520a9ac73333b6726f1f179c086db422c19dfd",
  "environment": "production",
  "dependencies": {
    "postgres": { "status": "up", "latencyMs": 33 },
    "redis": { "status": "up", "latencyMs": 7 }
  }
}
```

Read-only HTTPS probes after deployment:

| URL / method | Result |
| --- | --- |
| `GET https://voice.truevinecloud.online/` | 200 |
| `GET https://voice.truevinecloud.online/sign-in` | 200 |
| `GET https://voice.truevinecloud.online/app/campaigns` | 307 to sign-in |
| `GET https://voice.truevinecloud.online/admin` | 404 |
| `GET https://admin.voice.truevinecloud.online/admin` | 200 |
| `GET https://admin.voice.truevinecloud.online/admin/settings/voice-providers` | 200 |
| `GET .../admin/api/platform/voice-providers` | 401 |
| `GET .../admin/api/platform/voice-providers/SANDBOX/readiness` | 401 |
| `GET .../admin/api/platform/voice-providers/SANDBOX/history` | 401 |
| `PUT .../admin/api/platform/voice-providers/SANDBOX/activation` | 401 |
| `PUT .../admin/api/platform/voice-providers/SANDBOX/rotation` | 401 |
| `PUT .../admin/api/platform/voice-providers/SANDBOX/reencryption` | 401 |

Some initial probes failed with transient connection timeouts; each was retried
and the results above are the successful final observations. The checked-in
Admin Nginx contract still allows only `102.209.111.186/32`, denies all other
addresses, rejects client-supplied forwarding headers and marks proxied Admin
API responses `no-store`. Denial from an unapproved network was not
independently exercised in this task.

## Safety and non-execution

- No real provider activation, Test Connection against a live provider, call,
  SMS, campaign execution, wallet debit, payment or financial transaction was
  performed.
- No credential was requested, printed, stored or sent by an agent. The
  previously exposed sandbox key was not reused.
- No local server, PostgreSQL, Redis, Docker, lint, typecheck, unit test, E2E
  test, build or migration was run.
- No production data was edited directly.
- No W4-02, callback, billing, contacts, campaigns, SMS, WhatsApp or other
  deferred feature was implemented “while in there”.

## Remaining owner actions

Follow `docs/runbooks/first-controlled-voice-call.md` in the repository. Before
any call, the Platform Owner must:

1. Rotate the previously exposed sandbox credential if sandbox testing is
   reused, and configure the environment encryption key through the approved
   secret workflow.
2. Confirm the maximum charge in writing. The conservative prepared ceiling is
   UGX 290 unless the provider confirms a lower applicable charge.
3. Save encrypted credentials and a provider-issued, approved E.164 voice
   number, then run **Test Connection** and confirm stored-fact readiness.
4. Use the Admin UI to authorize activation explicitly and verify the sanitized
   audit event; production dispatch remains separately gated.
5. Give written authorization for exactly one controlled call to the approved
   recipient, then start and stop it under the runbook's stop conditions.

Until those steps produce evidence of a controlled real call, the official
W4-01 status remains `In Progress`.

## Related evidence

- `Truevine_Voice_MVP_Workplan_v4.csv` — authoritative W4-01 row.
- `docs/truevinevoice-release-audit-2026-11-29.md` — earlier release audit.
- `docs/w4-01-africas-talking-release-verification-2026-11-29.md` — foundation
  verification, now superseded by this implementation/deployment evidence.
- `docs/w4-01-africas-talking-contract.md` — verified provider contract.
- `docs/w4-04-first-live-call-readiness.md` — prepared but unexecuted call plan.

# W4-01 Africa's Talking adapter — release verification (2026-11-29)

## Decision

**W4-01 remains `In Progress`.** The Africa's Talking foundation is already
merged, hosted-verified and deployed in the current production release. The
authoritative workplan acceptance criterion, **“Controlled real call initiated”**,
has not been met. No live credential, provider-issued voice number, approved
recipient, written call approval or provider activation was available. No real
call, SMS, wallet charge, financial transaction or provider activation was
performed.

No source change was made in this task. The isolated branch
`feat/w4-01-africas-talking-completion` remained clean at the deployed base SHA,
so no new pull request or duplicate production deployment was warranted.

## 20-item verification report

1. **Authoritative task.** `Truevine_Voice_MVP_Workplan_v4.csv` records W4-01 as
   `In Progress`, acceptance **“Controlled real call initiated”**, environment
   `Live`, spec reference `§14`. The criterion was not rewritten because it is
   unmet.

2. **Release baseline.** Current `origin/main` and production SHA:
   `f2fce6defd1a3d7f088bb8b4978752d5703639b7`. The isolated branch was checked
   out from and remained exactly on that SHA.

3. **Existing implementation reused.** Relevant merged PRs are #137 (API
   provider wiring), #138 (worker fail-closed processors), #141 (Admin
   navigation), #142 (Admin provider configuration and credential check), #143
   (layout) and #145 (responsive Voice Providers redesign). A GitHub PR search
   found no unmerged W4-01 implementation PR.

4. **Source changes in this task.** None. No file in the isolated worktree was
   edited, committed or pushed. No other agent's work was overwritten.

5. **Hosted CI and deployment.** Hosted exact-main CI
   [46274725131](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46274725131)
   passed at the deployed SHA. Protected production deployment
   [46275119080](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46275119080)
   succeeded after its existing approval gate, produced
   `/var/www/TruevineVoice/releases/f2fce6defd1a3d7f088bb8b4978752d5703639b7-1795966450138`
   and reported `Verified deployment f2fce6defd1a3d7f088bb8b4978752d5703639b7`.
   No second deployment was dispatched.

6. **No local application testing.** No local server, PostgreSQL, Redis, Docker,
   lint, typecheck, unit test, E2E test or migration was run. Verification used
   source inspection, hosted GitHub Actions results and read-only HTTPS probes.

7. **Adapter contract.** `packages/telephony/src/adapters/africas-talking/africa-talking-voice.adapter.ts`
   uses the official REST contract verified against Africa's Talking's official
   Node SDK source: `POST https://voice[.sandbox].africastalking.com/call`,
   `apikey` header, `username`/`from`/`to`/`clientRequestId` form fields, and
   HTTP 200/201 acceptance. Prerecorded audio uses the documented JSON
   `callActions` `Play` form. No provider SDK is installed or imported by domain,
   pricing or general telephony code.

8. **Adapter safety.** The adapter validates E.164 `from` and `to`, requires a
   branded idempotency key, maps provider session IDs to neutral results,
   rejects non-queued/missing-session responses, enforces a timeout and records
   uncertainty without retrying. `fetchCallStatus` and `hangUp` are explicitly
   unsupported because the verified REST contract has no per-call polling or
   hang-up operation.

9. **Credential security.** `voice_provider_configurations` stores AES-256-GCM
   ciphertext with random IV, authentication tag and environment-specific AAD.
   The 32-byte base64 key has no fallback; missing or malformed configuration
   fails closed with HTTP 503 and makes no outbound request. List responses
   omit credentials; the Admin API-key field is write-only and cleared after
   save.

10. **Audit and concurrency.** Saves, tests and activation intent are written in
    an audited transaction with sanitized metadata. The table version is checked
    on write and stale writes return HTTP 409. Credential replacement clears
    verification and disables the stored configuration.

11. **Sandbox/production separation.** One row exists per allowlisted
    environment, the AAD includes the environment, the UI edits only the
    selected environment, and the adapter selects its host from an explicit
    environment. Sandbox must use username `sandbox`; production requires a
    provider-issued E.164 voice number.

12. **Non-billable Test Connection.** `PUT /platform/voice-providers/:environment/connection`
    only calls the documented read-only application-data endpoint
    `https://api[.sandbox].africastalking.com/version1/user?username=...` with
    the `apiKey` header and a 5-second timeout. It records `verified`,
    `rejected` or `unavailable` without placing a call or changing a wallet.

13. **Platform authorization.** Provider API routes require an authenticated
    session, `PlatformGuard`, `platform:technical:write` and, for writes, CSRF.
    The provider table is platform-owned and has no organization column.
    Callback organization/attempt identity comes only from dispatch-owned
    bindings, never from provider payload fields.

14. **Fail-closed runtime.** Production worker execution resolves to `disabled`
    regardless of mode; a disabled processor creates no BullMQ worker. The
    approved-tariff cost policy returns no price, callbacks require a strong
    configured key, and callback billing requires separate database and billing
    authorization. Missing configuration rejects callbacks with 503 before any
    request body is trusted.

15. **Admin UI.** The dedicated Admin host served
    `/admin/settings/voice-providers` with HTTP 200 and deployed markup for the
    breadcrumb, Voice Providers heading, Africa's Talking overview, environment
    selector, settings navigation and mobile shell. The API-key field remains
    write-only, Save and Test Connection are the exposed actions, and activation
    is intentionally disabled in the UI.

16. **Admin boundary verified live.** `GET /admin/api/platform/voice-providers`
    returned HTTP 401 without a session. The activation route
    `/admin/api/platform/voice-providers/SANDBOX/activation` returned HTTP 404,
    confirming that the Admin proxy allowlist still blocks activation. The
    checked-in Nginx contract allows only `102.209.111.186/32`, denies all other
    addresses, and rejects client-supplied forwarding headers. Denial from an
    unapproved network was not independently exercised.

17. **Customer-host separation.** `GET https://voice.truevinecloud.online/admin`
    returned HTTP 404, confirming that Admin remains off the customer host. The
    dedicated host `https://admin.voice.truevinecloud.online/admin` returned
    HTTP 200 from the currently allowed operator address.

18. **Health and preserved functionality.** At `2026-11-29T16:45:22.888Z`,
    `GET /health` returned HTTP 200 with `version`
    `f2fce6defd1a3d7f088bb8b4978752d5703639b7`, PostgreSQL `up` (50 ms) and
    Redis `up` (23 ms). Customer `/` and `/sign-in` returned 200;
    `/app/campaigns` returned 307 to sign-in. The deployment verifier confirmed
    the exact release directory and all four PM2 processes
    (`truevine-web`, `truevine-admin`, `truevine-api`, `truevine-worker`).

19. **No prohibited side effects.** No provider credential was requested,
     printed, stored or sent by an agent. No real provider request, outbound
     call, SMS, campaign execution, wallet debit, payment, migration application
     or VPS file edit was performed. The previously exposed sandbox key noted in
     local QA evidence was not used.

20. **Remaining acceptance work.** To close W4-01, the owner must provide a
    rotated sandbox credential if sandbox testing is reused, a production
    application and provider-issued Test Number, a written approved recipient,
    explicit maximum-charge approval and final written authorization for one
    call. Public callback ingress, production activation, campaign dispatch and
    billing remain separately gated. Credential rotation/history UI, provider
    readiness polling and authenticated live Admin/callback E2E remain outside
    this release decision.

## Related documents

- `F:\TruevineVoice\Truevine_Voice_MVP_Workplan_v4.csv` — W4-01 row.
- `docs/truevinevoice-release-audit-2026-11-29.md` — release reconciliation.
- `docs/w3-03-campaign-builder-release-verification-2026-11-29.md` — evidence
  format precedent.
- `docs/w4-01-africas-talking-contract.md` — verified provider contract.
- `docs/w4-04-first-live-call-readiness.md` — prepared but unexecuted call plan.
- `docs/adr/0027-fail-closed-api-provider-wiring.md`, `docs/adr/0028-admin-voice-provider-configuration.md`
  — wiring and activation-boundary decisions.

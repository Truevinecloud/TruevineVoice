# TruevineVoice release audit — 2026-11-29

The live production API now reports `f2fce6defd1a3d7f088bb8b4978752d5703639b7`, the merge SHA of PR #151. The protected [production deployment](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46275119080) succeeded after environment approval. The preceding production baseline was `a7490a2614fa18723cfe711643dd16cfd55f4b7a`, the merge SHA of PR #149, which completed the W3-02 browser recording/TTS workflow and repaired the merged W6-02 observability baseline. Its deployment verifier checked the configured web, API and Admin HTTP surfaces and all four PM2 processes. Independent post-deployment checks returned HTTPS 200 for `/` and `/health`, HTTPS 307 to `/sign-in` for `/app/audio` and `/app/campaigns`, and HTTP 401 for unauthenticated audio/campaign API probes. The API reported PostgreSQL and Redis up. Current W3-03 deployment and live read-only evidence are recorded in `docs/w3-03-campaign-builder-release-verification-2026-11-29.md`.

The PR [CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46267680295) and exact-merge [main CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46268149247) passed production build, lint/typecheck/Prisma validation, unit tests and E2E with disposable PostgreSQL/Redis and migration rehearsals. These results establish the CI gate, with functional acceptance tracked separately below. Direct VPS process inspection, production migration ledger inspection, authenticated portal workflows and production backup inspection remain outstanding. W3-02 evidence is in `docs/w3-02-release-verification-2026-11-29.md`. PR #151 hosted CI [46273937564](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46273937564) and exact-merge [main CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46274725131) passed for `f2fce6defd1a3d7f088bb8b4978752d5703639b7`; W3-03 evidence is in `docs/w3-03-campaign-builder-release-verification-2026-11-29.md`.

## W1-11 completion addendum — 2026-12-19

W1-11 is complete. PR #349 and its browser-acceptance follow-up PR #350 merged
to `main`; the exact merge SHA is `442eb7a0414e9c799c66fb0472c576732945b225`.
Main CI run [50462813530](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50462813530)
passed lint/typecheck/Prisma validation, unit tests, production build, billing
browser checks and E2E/security/remediation tests. Protected deployment run
[50463402899](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50463402899)
completed successfully for that exact SHA.

Post-deployment read-only acceptance reported the exact SHA from `/health`, with
PostgreSQL and Redis up. Authenticated customer and Admin sessions loaded their
production shells; customer `/`, `/health`, `/app`, contacts, campaigns, audio,
billing and reports routes returned HTTP 200, while Admin `/admin`, `/admin/api/me`
and the operations identity endpoint returned HTTP 200. The responsive
acceptance matrix and 15 screenshots are retained in
`docs/evidence/w1-11-browser/`. The pre-existing nested Admin `<main>` issue
remains explicitly deferred in `docs/technical-debt/w1-11-admin-nested-main.md`;
it was not silently waived. No calls, provider operations, payments, wallet
mutations or production data mutations were performed.

## W1-02 completion addendum — 2026-12-19

W1-02 is complete. The existing monorepo implementation was recovered rather
than duplicated from PR #348, `chore: make W1-02 monorepo acceptance
reproducible`, merged at `d9c6416203efc10fc28d3bf35ed155c15bf730ae`.
Its hosted checks and current exact-main CI run
[50500054257](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50500054257)
passed Prisma generation/validation, lint/typecheck, unit tests, end-to-end
tests and production build.

An independent clean clone of `4c661f4e76e42bcc72d91dcae24a66808b5f4303`
installed successfully under Node `24.19.0` and npm `11.17.0`. Its isolated
Compose stack reached healthy PostgreSQL and Redis on loopback ports `57432`
and `57379`. The local replay could not redownload Prisma's schema engine
because `binaries.prisma.sh` was unavailable through the execution
environment's DNS; the same step is green in PR #348 and current exact-main
CI, with no checksum bypass. A separate Docker bind-mount lint replay hit
host-resource contention; its targeted removal did not return a Docker exit
event and the command exited while still at its `eslint .` start line. This is
not a lint result and did not alter repository files.
Full evidence is in
`docs/evidence/w1-02-fresh-clone-acceptance-2026-12-19.md`.

## W2-01 custom-role runtime addendum — 2026-12-20

The W2-01 runtime gap identified in this audit has been implemented at commit
`087c52e`. Existing custom-role management was present, but the organization
guard, transactional tenant-write recheck and `/me` projection did not consume
assigned user-scoped grants; the Prisma organization grant lookup was also an
empty stub. The implementation now resolves active non-archived assignments by
organization and user, uses the shared effective-permission resolver in the
guard and `/me`, and rechecks approved delegable grants after the existing
organization lock inside tenant-write transactions.

The full API suite passed 99 files and 1,554 tests, with repository typecheck,
production build, API lint, disposable PostgreSQL/Redis health and API
`/health` startup verification also passing. Evidence is in
`docs/evidence/w2-01-custom-role-runtime-2026-12-20.md`.

At the time of this local addendum, W2-01 remained **In Progress** in the CSV
pending hosted CI, protected deployment and read-only live acceptance. No
production data or provider operation was performed.

## W2-01 final hosted/live acceptance — 2026-12-20

PR [#352](https://github.com/Truevinecloud/TruevineVoice/pull/352) merged the
custom-role authorization fix to `main` at
`6004026b5417f359f4e1dd6af0c3802330cfa00e`. Exact-main CI
[50541906502](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50541906502)
passed lint/typecheck/Prisma validation, unit tests, end-to-end tests and the
production build. The protected deployment
[50542651904](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50542651904)
completed successfully for that exact SHA.

Read-only live acceptance then confirmed `/health` HTTP 200 with the exact
release version, API `ok`, PostgreSQL `up` and Redis `up`. The authenticated
customer `/api/me` response reported accepted terms and the expected
organization membership with effective campaign read/create permissions. Own
organization and campaign reads returned HTTP 200; the foreign synthetic
organization returned HTTP 403 for both organization and campaign reads. The
customer and dedicated Admin portals loaded, and Admin health reported the
same release SHA and healthy PostgreSQL/Redis dependencies. The voice provider
remained `CONFIGURED_NOT_READY`; no provider, call, payment, wallet or SMS
operation was performed.

W2-01 is now **Complete** in the authoritative CSV. Evidence is in
`docs/evidence/w2-01-custom-role-runtime-2026-12-20.md`.

## Workplan reconciliation

Original status comes from `Truevine_Voice_MVP_Workplan_v4.csv`, whose status differs from the assignment for several items. The baseline below applies to the deployed SHA above. “Retain” preserves the historical label pending the additional evidence shown. The assignment covers 29 workplan entries through W6-04. The CSV additionally contains ten entries for later milestones and overlapping UI, RBAC and release work. This evidence supplements the CSV.

| Task | CSV status | Implementation, verification and remaining acceptance | Recommended status |
| --- | --- | --- | --- |
| W1-01 Freeze MVP boundaries | Done | CSV is present in the local branch. Confirm signed scope and separate authoritative MVP specification. | Retain recorded status pending sign-off evidence |
| W1-02 Monorepo | Complete | PR #348 and current exact-main CI pass the clean-checkout install, Prisma generation/validation, lint/typecheck, test and production-build gates. Independent clone install and isolated PostgreSQL/Redis health checks passed; the local Prisma rerun was DNS-blocked without weakening the hosted evidence. See `docs/evidence/w1-02-fresh-clone-acceptance-2026-12-19.md`. | Complete |
| W1-03 Contabo VPS | Done | Live endpoint and existing deployment proven. SSH and baseline resource evidence remain unverified. | Retain recorded status |
| W1-04 VPS hardening | Done | Deployment runbook records access constraints. Host hardening checklist and restricted-network denial remain unverified. | Retain recorded status |
| W1-05 Domain and HTTPS | Done | Customer and Admin hostnames and API health responded over HTTPS. | Done |
| W1-06 GitHub Actions to Contabo | Done | Exact tested commit deployed through a protected dispatch. CSV says push deploys; main push runs CI and production dispatch is separate. | Done under the protected dispatch policy |
| W1-07 Release and rollback | Done | `docs/runbooks/production-deployment.md` describes the release layout and code rollback. Obtain retained READY release and prior rollback evidence from the VPS. | Retain recorded status |
| W1-08 Environment secrets | Done | Successful deployment establishes usable deployment credentials. Current secret scan and exposure remediation attestation are outstanding. | Reopen for verification |
| W1-09 PostgreSQL and Redis | Done | Live API reports both dependencies up. Persistence and network exposure remain unverified here. | Retain recorded status |
| W1-10 Automated backup | In Progress | `infrastructure/backup/` contains timer, encrypted backup and restore tooling. Require evidence of nightly success, off-server retention, checksums and readable archives. | In Progress |
| W2-01 Auth, orgs, RBAC and terms | Complete | Custom-role assignments are resolved by organization and user, effective permissions are enforced by the organization guard and transactional tenant-write checks, and `/me` projects the same effective permissions. Focused and full API tests, exact-main CI, protected deployment `50542651904`, live exact-SHA health, authenticated `/api/me`, own-tenant 200 reads and foreign-tenant 403 reads passed. See `docs/evidence/w2-01-custom-role-runtime-2026-12-20.md`. | Complete |
| W2-02 Contacts, groups and import | In Progress | Root API wires `ContactsModule`. See `docs/w2-02-acceptance.md`. Import, suppression, tenant-safe export and user workflow acceptance still need direct evidence. | In Progress |
| W2-03 Live test data policy | Not Started | `npm run rollout:test-accounts -- inventory` exited successfully and returned 11 named synthetic identities. `docs/runbooks/production-test-account-execution.md` documents separately signed enablement and cleanup via audited suspension and session revocation. The exact-SHA CI passed the isolated signed rollout rehearsal. Production fixture authorization and availability remain unverified. | In Progress, production fixture approval needed |
| W3-01 Audio library and storage | In Progress | `AudioModule` is wired. RC1 integrated storage and quota controls. Verify production playback, persistence, quota, deletion and campaign references with approved fixtures. | In Progress |
| W3-02 Recording and TTS | In Progress | PR #149 completed the recording preview/save/discard and TTS retry/new-request browser workflow and repaired the merged W6-02 baseline. Hosted PR CI 46267680295, exact-main CI 46268149247 and protected deployment 46268594485 passed for merge SHA `a7490a2614fa18723cfe711643dd16cfd55f4b7a`; live HTTPS/health/protected-route probes passed. See `docs/w3-02-release-verification-2026-11-29.md`. Live authenticated recording/TTS/campaign acceptance and TTS provider activation remain outstanding. | In Progress |
| W3-03 Campaign builder | In Progress | PR #151 merged at `f2fce6defd1a3d7f088bb8b4978752d5703639b7`; PR CI 46273937564 and exact-main CI 46274725131 passed; protected deployment 46275119080 succeeded. Live HTTPS health reports the exact SHA with PostgreSQL and Redis up; protected campaign/contacts/groups/audio pages redirect to sign-in and APIs return 401. Preparation links and preflight audio recheck are deployed. Authenticated draft/preflight/campaign acceptance, approved tariffs/spend cap and provider activation remain outstanding. See `docs/w3-03-campaign-builder-release-verification-2026-11-29.md`. | In Progress |
| W3-04 Pricing Engine v1 | In Progress | [PR #146](https://github.com/Truevinecloud/TruevineVoice/pull/146) adds exact integer summarization for already-rated line items and connects draft review to the server pricing response. Isolated tests cover amounts, shortfall, cap, expiry, currency, overflow, client-price rejection and rendering of server fields. The production code returns pricing unavailable. Signed Section 16, approved rates, live wallet and spending controls, and authenticated quote acceptance are outstanding. | In Progress |
| W4-01 Africa's Talking adapter | In Progress | Foundation merged in #137/#138/#141/#142/#143/#145 and deployed at `f2fce6defd1a3d7f088bb8b4978752d5703639b7`. Hosted exact-main CI [46274725131](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46274725131) and protected deployment [46275119080](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46275119080) passed. Live health reports the exact SHA; customer routes, customer-host `/admin` blocking, dedicated Admin host, provider API authorization and blocked activation route were verified read-only. Adapter, encrypted configuration, Test Connection, fail-closed wiring and Admin UI are present. The CSV acceptance criterion "Controlled real call initiated" remains unmet: no live key/voice number/recipient/written approval was available and no call, activation, charge or SMS was performed. See [W4-01 release verification](./w4-01-africas-talking-release-verification-2026-11-29.md). | In Progress, live call acceptance gated |
| W4-02 BullMQ execution | In Progress | Worker registers campaign execution and callbacks. Require environment-specific restart, reconciliation and duplicate-attempt evidence. | In Progress |
| W4-03 Public callback pipeline | In Progress | `AfricaTalkingCallbackModule` and `CallbackWorkerModule` are registered. Verify focused duplicate/out-of-order evidence and approved provider interoperability. | In Progress |
| W4-04 Remote live E2E | Not Started | Prior readiness materials exist locally. Requires approved test recipient and provider path and end-to-end evidence. | In Progress, live acceptance gated |
| W5-01 Ledger and usage events | Not Started | RC1 integrates usage settlement and synthetic reconciliation. Require duplicate settlement and wallet reconciliation evidence for the accepted workflow. | In Progress |
| W5-02 Mobile-money and payments | Not Started | Provider configuration and payment intents are registered. #133 adds MTN/Airtel contract planning. Genuine verified provider top-up and reconciliation remain unproven. | In Progress, provider evidence required |
| W5-03 Analytics, call logs and export | Not Started | `AnalyticsModule` is registered. Require metrics and export comparison against attempts and ledger. | In Progress |
| W5-04 Minimal SMS fallback | Not Started | `SmsFallbackModule` is registered and RC1 includes entitlement and synthetic safeguards. Require focused eligibility, consent, suppression, billing and idempotency acceptance. | In Progress |
| W6-01 Pause, cancel and low balance | Not Started | RC1 integrates reliability controls. Additional W6-01c worktree exists. Require restart and no-new-paid-work evidence and review unique recovery changes. | In Progress |
| W6-02 Logs, metrics and alerts | In Progress | RC1 integrates observability services. Verify alert configuration, delivery and production log evidence. | In Progress |
| W6-03 Backup restore drill | Not Started | [Exact-SHA isolated restore CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46236461409) passed encrypted backup tests, safety and Docker stub regressions, real PostgreSQL restores and cleanup on `53fb9437c010314ed92cbc44859988f5c08d9c6e`. Require an authorized production-backup restore to an isolated target with measured time, tenant, wallet and relationship reconciliation, and Redis recovery evidence. | In Progress, restore authorization required |
| W6-04 Resource review | Not Started | `packages/shared/src/resource-collector.ts` and Admin resource UI exist. Require measured host baseline and reviewed thresholds. | In Progress |
| W1-11 Design system and shell | Complete | Deployed at `442eb7a0414e9c799c66fb0472c576732945b225` through protected deployment `50463402899`. Responsive customer/Admin shells, shared component baseline, keyboard/focus behavior, ARIA drawer behavior and authenticated read-only production routes were accepted. Pre-existing nested Admin `<main>` elements remain separately documented technical debt. | Complete |
| W2-04 Customer RBAC | Not Started | Existing permission matrices, HTTP authorization tests and organization scoping provide source and CI evidence. Verify exact deny-case coverage and reconcile with W2-01. | In Progress |
| W3-05 Core workflow UI | Not Started | Customer, campaign and analytics surfaces are deployed. Review the authenticated end-to-end browser workflows with the owner. | In Progress |
| W5-05 MVP Admin console | Not Started | Dedicated Admin portal and operations routes are deployed. Pilot organization administration through approved accounts remains unverified. | In Progress |
| W6-05 Admin roles and audit | Not Started | Auditor correction merged via #140. Verify each Admin role and transactional audit behavior with approved accounts. | In Progress |
| W7-01 Pilot onboarding | Not Started | Pilot completion evidence was unavailable. Acceptance requires participating organizations to complete authorized campaigns. | Not Started pending pilot evidence |
| W7-02 MVP metrics | Not Started | Analytics implementation exists. Pilot report evidence was unavailable. | Not Started pending pilot evidence |
| W7-03 RBAC and tenant isolation testing | Not Started | Existing defensive authorization and isolation regression tests provide partial evidence. The full acceptance record remains unavailable. | In Progress |
| W8-01 Production readiness | Not Started | The protected deployment and health checks are verified. The signed readiness record and functional acceptance remain outstanding. | In Progress |
| W8-02 Go/no-go and V1 backlog | Not Started | Signed decision and backlog evidence were unavailable. | Not Started pending decision evidence |

## Integration and security evidence

- #130 and #132–#142 are merged. #132 integrated RC1, #134 changed release governance, #135 preserved Admin access, #136 documented migration policy, #137/#138 wired API and worker modules, #139 addressed dependency security, and #140 corrected the auditor E2E structural assertion. #141/#142 updated Admin voice-provider navigation and configuration.
- #129 and #131 remain open. The existing RC1 integration matrix records extraction and deduplication from #129 and excludes credential-like artifacts associated with #131. This audit checked #131 metadata only. Verify rotation or revocation and coordinate repository exposure response with the owner.
- The [earlier main CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46198138048) failed E2E. The [post-#140 CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46219068120) and the current exact-SHA CI passed. This audit did not run two successive E2E invocations against the same disposable services.
- The local docs-only commits `32260ba` and `394ff17` remain outside main. Their wording needs revalidation against #140–#142 and the successful protected deployment. Do not apply the entire stale branch snapshot.
- RC1 migration documentation records 33 reviewed entries, including 11 additions relative to the RC baseline, and isolated fresh and upgrade rehearsals. GitHub reports successful activation. A current redacted migration ledger, checksum comparison and restore evidence are still needed for production acceptance.
- The active local worktree had nine pre-existing modified API files on `feat/rbac-013-sensitive-action-audit`. Other worktrees include release, Admin, migration and W6-01c work. The working changes were preserved.

## Evidence required to close acceptance

- Confirm the signed MVP specification and the intended home for the workplan. The CSV is tracked on the active local branch and absent from current `main`.
- Supply or enable authorized read-only VPS access for release path, PM2 worker status, migration ledger, persistence, backup timer/off-server archive metadata, and application logs. Provide an approved isolated restore target and backup reference for the restore drill.
- Provide approved synthetic production accounts for tenant and role checks. Live calls, SMS and payment acceptance require separate provider evidence and explicit authorization.
- Complete targeted verification for RBAC-001 through RBAC-015 and the overlapping workplan entries W2-04 and W6-05. Relevant source and reports are indexed under `docs/`, including dedicated RBAC-011, tenant-isolation, sensitive-audit and controlled-support-access evidence. The successful hosted suite does not demonstrate every live permission or the behavior of unwired custom-role writes.

# W2-04 customer RBAC acceptance reconciliation

Audit date: 2026-12-31. Base: `e0922f404ae7eceacfa02e4f076b101e0fb9849a`.
Working branch: `audit/w2-04-customer-rbac`.

## Decision

**Implemented with substantial automated evidence; acceptance remains partial.**
Do not reconcile the authoritative workplan to Complete yet. Its former W2-04
`Not Started` label conflicted with the implemented API/UI and the December 1
handoff. Final integration reconciles it to **In Progress**, not Complete:
existing evidence is not a signed-off live five-role matrix.

W2-01 is Complete; its existing hosted/live evidence is reused rather than
repeating a production deployment. See
[W2-01 runtime acceptance](evidence/w2-01-custom-role-runtime-2026-12-20.md).
That live evidence proves own-tenant 200 / foreign-tenant 403 for the tested
session, not all roles or today's deployed release.

No production accounts, calls, SMS, payment or wallet operations were created.
This correction adds tests and evidence only, not permissions or runtime behavior.

## Authoritative customer role matrix

Source: `packages/auth/src/permissions.ts`. Each grouped row applies separately
to every named permission. Y is a registry grant, not proof that every possible
endpoint or provider operation exists or is operationally approved.

| Permission(s) | Owner | Admin | Campaign Manager | Billing | Viewer |
| --- | --- | --- | --- | --- | --- |
| `organization:read` | Y | Y | Y | Y | Y |
| `organization:update` | Y | Y | — | — | — |
| `ownership:transfer` | Y | — | — | — | — |
| `member:read` | Y | Y | — | — | Y |
| `member:invite`, `member:update`, `member:remove` | Y | Y | — | — | — |
| `invitation:read`, `invitation:revoke` | Y | Y | — | — | — |
| `campaign:read` | Y | Y | Y | — | Y |
| `campaign:create`, `campaign:update`, `campaign:delete` | Y | Y | Y | — | — |
| `campaign:launch`, `campaign:pause`, `campaign:resume`, `campaign:cancel` | Y | Y | Y | — | — |
| `audio:read` | Y | Y | Y | — | Y |
| `audio:create`, `audio:update`, `audio:delete` | Y | Y | Y | — | — |
| `contact:read`, `contact:create`, `contact:update`, `contact:import` | Y | Y | Y | — | — |
| `billing:read`, `billing:update`, `wallet:read` | Y | — | — | Y | — |
| `reporting:read` | Y | Y | Y | — | Y |

This covers all 29 registry permissions. There is no independent
`contact:delete`: existing contact/group deletion uses `contact:update`.
Preflight uses `campaign:update`. Do not silently change either policy during
acceptance reconciliation.

Custom roles add only the approved eight-permission subset:
`organization:read`, `campaign:read`, `campaign:create`, `campaign:delete`,
`audio:read`, `contact:read`, `contact:create`, `reporting:read`.
Current grants are organization/user-scoped and rechecked on requests and
transactional writes. Platform roles (`PLATFORM_OWNER`, `OPERATIONS_ADMIN`,
`BILLING_ADMIN`, `SUPPORT_ADMIN`, `TECHNICAL_ADMIN`, `AUDITOR`) use a disjoint
namespace and do not independently grant customer membership. An identity
holding both is checked against the authority required by the requested route;
support access has its own approved-session boundary, not a blanket bypass.

## Enforcement and evidence inventory

| Contract / surface | Implementation and evidence | Assessment |
| --- | --- | --- |
| Registry role/permission policy | `packages/auth/src/permissions.spec.ts`; `apps/api/test/authorization.guard.spec.ts` | Automated coverage; independent policy assertions supplement registry-derived expectations |
| Direct API access / 403 | `apps/api/test/customer-role-http.spec.ts`: five roles × 30 concrete routes, real Nest controllers/guards/filter over HTTP | 150 tests pass; 82 own-tenant allowed, 68 own-tenant denied, plus 150 foreign-path denials with forged own-tenant query/body; services are spies, not production stores |
| Organization/settings, ownership, team, invitations | `OrganizationsController`; organization service transaction policy; `authorization.e2e-spec.ts`, `organization-admin.e2e-spec.ts` | Existing escalation/owner protection and HTTP evidence reused; all-role live review pending |
| Contacts/groups/import | `ContactsController`, org-scoped stores, `contact:update` deletion policy; contacts/group HTTP and database suites | Implemented; representative permission probes added, not every endpoint permutation |
| Audio | `AudioController`, org-scoped assets and transactional authorization; audio HTTP/database suites | Implemented; test service stubs perform no storage/TTS operation |
| Campaigns and reporting | `CampaignsController`, `AnalyticsController`; campaign HTTP/service and analytics suites | Read/write/report routes covered; activation is stubbed, not permission to place calls |
| Billing/wallet | `BillingController`, spending-cap route; billing HTTP/database suites | Owner/Billing versus other roles now probed over HTTP; no actual financial side effect |
| Custom-role management | `CustomRolesController`, `CustomRoleService`; W2-01 effective-grant evidence | Management read and assignment permission consumers probed; delegation remains a service/database responsibility |
| Cross-tenant isolation | Path organization plus current membership; composite database keys and `authorizeTenantWrite`; `tenant-isolation.e2e-spec.ts`, `security-remediation.e2e-spec.ts` | Existing PostgreSQL evidence reused; new HTTP suite does not independently prove database isolation |
| Session/terms/CSRF/lifecycle | `SessionGuard`, `OrganizationGuard`, `CsrfGuard`; auth service, authorization and security-remediation suites | Existing expiry/revocation/suspension/terms/CSRF tests reused, not reimplemented |
| No unauthorized business effects | New HTTP matrix asserts no service spy called after denial; transactional write authorization tests cover stale grants | Verified at controller boundary; spy assertions are not proof of database rollback |
| Denial audit privacy | New matrix requires org/actor/scope/outcome, permission and `insufficient_permission` reason; rejects body canary, raw session and CSRF values in denial | In-memory sink evidence; existing audit/store suites own durable redaction/immutability |
| Frontend navigation, pages, actions | `AppNavigation`, page permission gates, `OrganizationWorkspace`; navigation, Campaign Manager, contacts/groups, campaign read-only, billing and workspace component suites | Implemented/presentational only; API remains the security boundary |
| Platform/customer separation | Permission namespace tests, platform guards and Campaign Manager HTTP denial suite | Existing automated evidence reused; no claim of a newly run six-platform-role live matrix |
| Responsive five-role browser acceptance | Repaired `role-switch-browser.mjs` plus `role-switch-ui.mjs` | Hosted functional verification passed on `62402a9`: real rendered UI, registry-aligned synthetic API, five roles × desktop Chromium/mobile WebKit; 130 screenshots; final stabilized capture verification tracked on PR #379 |

The new HTTP suite represents 26 distinct permissions with concrete endpoint
decorators, plus repeated analytics, spending-cap and role-management consumers.
`campaign:pause`, `campaign:resume` and `campaign:cancel` have no corresponding
customer HTTP endpoints in this inspected controller; registry/guard assertions
must not be presented as implemented controls. It is not an exhaustive
five-role × every-endpoint PostgreSQL E2E matrix.

## Frontend findings and remaining gaps

1. **Browser evidence quality (original audit):** `infrastructure/scripts/role-switch-browser.mjs`
   used a synthetic API, obsolete permission names (`report:read`,
   `analytics:read`, `analytics:export`, `billing:write`) and `/me` fixtures
   without effective `permissions`. Its permission checks mostly call that mock
   API directly rather than asserting rendered navigation or real API guards.
   Its legacy platform matrix did not exercise Support Admin or Auditor.
   A green legacy run is not W2-04 live acceptance. Final integration replaces
   those fixture permissions with the canonical registry, supplies effective
   `/me` permissions, corrects obsolete expectations, requires exact 403s and
   adds actual rendered navigation, direct-route, action and read-only checks.
   Screenshots now fail the workflow if absent. This is UI acceptance against
   fixtures, not a claim that the fixture API proves server authorization.
2. **401/403 recovery UX:** contacts/analytics distinguish recovery states;
   several other mutation/role views show generic errors. The workspace
   revalidation and API still enforce access, but consistent mid-session
   recovery is not fully verified.
3. **Latent billing display mismatch:** dashboard and billing org-switcher check
   `billing:read` alone, while billing page/sidebar also require `wallet:read`.
   Current built-in roles pair both and custom roles cannot receive either;
   no current bypass was identified. Keep this distinct from a live defect.
4. **Query normalization:** client role pages take the first repeated
   `organization` parameter, unlike server components that reject repeated
   values. Membership/API enforcement remains intact.
5. **Documentation drift:** generated QA matrix still says no contact dashboard
   exists, and the layout comment overstates per-route server permission checks.
6. **Audit limitation:** a missing target organization cannot satisfy the audit
   foreign key; audit-sink failure does not change the correct denial response.
   This is an existing documented ADR 0009 limitation, not silently repaired here.
7. **Live sign-off:** no owner-signed W2-04/W6-05/W7-03 five-role live matrix
   was established. Existing production test-account safeguards and approvals
   remain mandatory; do not provision accounts or mutate production to manufacture
   evidence.

Acceptance next steps: verify the repaired browser harness and review its
screenshots across the five customer roles and desktop/mobile viewports; retain
the distinction between mock UI tests, real API tests and database evidence;
perform the approved live role review at the next authorized release window.
Do not deploy solely to repeat earlier verification.

## Verification and execution record

Commands below are in invocation order for the resumed work; paired entries
were launched concurrently. File inspection used read/glob/grep tools.

1. `git status --short`: only the new HTTP spec was untracked.
2. `npm run test --workspace @truevine/api -- --run test/customer-role-http.spec.ts`:
   80 passed / 70 failed. Fixed the test stub's non-array custom-role result and
   corrected its expected audit reason to the existing documented
   `insufficient_permission` contract. Prior checkpoint setup attempts also
   timed out because Proxy stubs exposed a never-settling `then`; replaced them
   with explicit service operation spies, without raising timeouts.
3. `npm run test --workspace @truevine/api -- --run test/customer-role-http.spec.ts test/authorization.guard.spec.ts test/route-guards.spec.ts test/campaign-manager.http.spec.ts`
   and `npm run lint`: 626 tests passed; lint passed.
4. `npm run typecheck` and `npm run build`: typecheck initially failed two
   possibly-undefined mock references; production build passed all workspaces.
   Mock references were made explicit without suppressions or weaker settings.
5. `npm run typecheck`: passed all workspaces.
6. `$env:REDIS_URL='redis://localhost:56379'; npm run test`: API 101 files /
   1,726 tests passed (including the final 150-test matrix); other workspaces
   passed except one shared Redis concurrency test timing out at 5 seconds.
   Overall command failed, so its chained deployment tests did not execute.
7. `gh pr view 378 --json url,state,headRefOid,statusCheckRollup`: observability
   PR remains open at `411bbdf63386ee441d1133f7edc46c70cd5e6526`;
   all 11 hosted checks succeeded. These checks are for PR #378, not these
   uncommitted W2-04 additions.
8. `npm run test:deployment`: 510 passed / 3 existing Windows/POSIX skips.
   Backup and db-verify runtime scripts explicitly skip on Windows; their
   static checks passed.
9. `$env:REDIS_URL='redis://localhost:56379'; npm run test --workspace @truevine/shared -- --run src/alert-tracker-store.redis.spec.ts`:
   all 6 passed without modifying the test or its timeout. This focused rerun
   does not retroactively make the failed full test command green.
10. Final `npm run lint`, `git diff --check`, `git status --short`: lint and
    tracked-diff whitespace checks passed; only the two new files listed below
    are untracked. Neither was committed or pushed. The whitespace command
    does not inspect untracked files.

Warnings: existing Vite CommonJS/native-loader warning, expected synthetic
audit/worker failure-path logs, and the Windows-only skips above. PR #378's
role-switch job reported no screenshot artifacts and a Node 20 action
deprecation warning; passing that job is not screenshot acceptance.
No new PostgreSQL E2E or browser/live verification was run for this addition.

Files created:

- `apps/api/test/customer-role-http.spec.ts`
- `docs/w2-04-acceptance.md`

## Final integration — git, live access and verification

The existing dedicated branch is based on verified `origin/main` at `e0922f4`.
The worktree initially contained only the two untracked W2-04 files; no unrelated
edits were discarded. The repository is PUBLIC and no paid service is added.

PR [#378](https://github.com/Truevinecloud/TruevineVoice/pull/378) is independently
traceable at `411bbdf63386ee441d1133f7edc46c70cd5e6526`, open/mergeable with all
11 hosted checks successful. Its exact seven-file scope is:

- `apps/api/src/auth/auth.module.ts`
- `apps/api/src/middleware/correlation-id.middleware.ts`
- `apps/api/src/middleware/correlation-id.middleware.spec.ts`
- `apps/api/test/health.e2e-spec.ts`
- `infrastructure/scripts/deploy.mjs`
- `infrastructure/scripts/deploy.spec.ts`
- `docs/w6-02-acceptance.md`

It commits correlation-ID global registration and safe-input validation,
real-stack header tests, silent PM2 JSON reads and cold/warm/fail-closed parsing
tests. These W6-02 files are not included in the W2-04 branch.

The 150 new HTTP tests use the **actual** `SessionGuard`, `OrganizationGuard`,
`CsrfGuard`, controller decorators and exception filter. No guard is overridden
and no HTTP authorization response is mocked. Injected stores are fakes and
business services are spies: this proves controller authorization before service
effects, not service delegation or database transactions. Every case additionally
tries a foreign path with own-tenant query/body claims and checks exact 403 and
zero service calls, including Owner. Existing `organization-admin.e2e-spec.ts`
covers Admin self-promotion, member-to-Owner promotion, Owner invitations and
ownership transfer denials using real services/PostgreSQL; hosted E2E is required
to confirm those unchanged contracts on this exact branch.

At `2026-12-31T15:05:31Z`, read-only live inspection found:

- `GET /health`: HTTP 200, status `ok`, production release
  `0bec9ba461281a0a2722518187fea71536e6a517`, PostgreSQL/Redis both `up`.
- `/app` redirected to `/sign-in`; `GET /api/me` returned HTTP 401
  `unauthenticated`. No credentials were supplied or guessed.
- The production-account HTTP checklist still labels its cases **NOT RUN**.
  No authenticated account inventory was available in this session; intended
  account names in runbooks are not proof those accounts exist or are authorized.

**Exact external dependency:** an existing authorized test-account custodian must
provide an authenticated session for each approved customer role, with personally
accepted current terms and approved synthetic tenant scope; if accounts need
provisioning, W2-03's owner-signed rollout/action authorization and fixture custody
must be completed first. See `docs/runbooks/production-test-account-execution.md`
and `docs/runbooks/production-test-account-http-checklist.md`. W2-04 sign-off cannot
be inferred from the unauthenticated check. No production data/permissions were
changed, no account created, no deployment/restart triggered.

Final-integration commands (invocation order; independent calls ran concurrently):

1. `git status --short --branch`; `git fetch origin`;
   `gh pr view 378 --json url,state,baseRefName,headRefName,headRefOid,mergeStateStatus,files,commits,statusCheckRollup`:
   confirmed separate scope, baseline and CI as above.
2. `git log -5 --oneline --decorate origin/main`;
   `gh repo view --json visibility,defaultBranchRef,viewerPermission`:
   baseline `e0922f4`, PUBLIC, repository permission ADMIN.
3. `npm run lint`; focused four-suite API command from verification item 3:
   lint passed; 626 tests passed with all added cross-tenant probes.
4. `gh api repos/Truevinecloud/TruevineVoice/branches/main/protection`:
   HTTP 404 (no legacy branch protection); `gh api repos/Truevinecloud/TruevineVoice/rulesets`:
   active `AuthorisedCI/CD` ruleset exists. This is not permission to bypass it.
5. `npm run typecheck`: all workspaces passed.
6. Inspected the active ruleset: six mandatory CI checks, strict up-to-date
   baseline, PR required, no bypass actors. Subsequent lint passed.
   `git add` staged only the scoped W2-04 paths; `git diff --cached --check`
   initially found one new trailing-space line, which was removed; recheck passed.
7. Dedicated W2-04 PR:
   [#379](https://github.com/Truevinecloud/TruevineVoice/pull/379).
   Commits were made/pushed normally (no history rewrite): initial HTTP/UI
   integration, DTO/heading corrections, then loaded positive-state assertions.
   The original full local suite failure above is retained; no Redis timeout
   or test expectation was suppressed.
8. Read-only browser inspection used GET only. The in-app session was signed
   out; the separate paired real browser reported offline/reconnecting, with
   no usable lent production session. No login attempt or production account
   provisioning was performed.
9. `gh pr checks 379` and event-based `gh event listen` track hosted checks
   without polling. One listener invocation was mistakenly bounded to one
   second and terminated; it was replaced with a correctly bounded listener.
10. `git show 411bbdf -- ...` reconfirmed the committed W6-02 implementation;
    `git diff origin/main...HEAD --name-only` confirmed independent W2-04 scope;
    `git status --short --branch` confirmed a clean pushed branch.
11. `gh run view 52989175523 --log-failed`: the first completed browser run
    failed because empty Contact Groups renders two valid Create group buttons.
    The harness now checks every matching action is visible/enabled instead of
    assuming uniqueness; negative assertions still require zero controls.
12. `gh run view 52989757312 --log-failed`: reports correctly rendered two
    No calls yet headings (organization totals and call history). Corrected
    the new locator to require both empty states, retaining loaded-data checks.
13. `gh run view 52990384410 --log-failed`: all five desktop role UI matrices
    passed; mobile Owner completed its assertions but WebKit reported RSC
    prefetch access-control errors during rapid document transitions. Added
    network-idle navigation/settling as used by existing browser harnesses.
    The uncaught-page-error assertion remains intact; no errors are filtered.
14. All 11 checks passed on `62402a9fa1ba699cb2b8653bf19f39dfe9fd4f82`:
    [CI 52991080321](https://github.com/Truevinecloud/TruevineVoice/actions/runs/52991080321)
    and [role browser 52991078987](https://github.com/Truevinecloud/TruevineVoice/actions/runs/52991078987).
    Logs explicitly confirm the new HTTP file's **150 passed**, unchanged Redis
    suite's **6 passed**, tenant-isolation E2E **67 passed**, authorization E2E
    **23 passed**, organization-admin E2E **20 passed**, plus both browser
    engines for every customer role. The old local full-suite failure remains
    reported; no further Redis investigation was warranted.
15. `gh run download 52991078987 --name role-switch-browser-artifacts --dir role-switch-artifacts/verified-62402a9`:
    downloaded all 130 PNGs (artifact `18340593803`, 11,075,928 bytes).
    Inspected desktop navigation/settings for all five roles, mobile navigation
    for all five, Viewer campaign read-only, Admin billing denial and Billing's
    permitted billing view. Desktop permissions and sampled page states matched.
    Mobile navigation screenshots were mid-slide and clipped labels: capture now
    waits for network idle and disables screenshot animations to record the
    completed UI transition, without changing application CSS or assertions.
    The final exact-head check/artifact and review are recorded on PR #379.

Hosted results and screenshot review are recorded on PR #379 against its exact
head SHA. Every required check must be green before normal PR merge. The
browser workflow must produce its screenshot artifact; a legacy green mock-API
run without rendered assertions/screenshots is not sufficient evidence.

Files changed/created in final integration additionally:

- `infrastructure/scripts/role-switch-browser.mjs`
- `infrastructure/scripts/role-switch-ui.mjs`
- `.github/workflows/role-switch-browser.yml`
- `README.md`
- `Truevine_Voice_MVP_Workplan_v4.csv`
- `.gitignore` (generated role-switch screenshots)

## Dependencies and deferred work

- **W6-02 remains In Progress:** PR #378 corrections are CI-green, but live
  alert routing/delivery still needs owner-approved destination, secret custody
  and a controlled synthetic-delivery window. No production restart/redeploy.
- **W3-05 remains dependency-blocked for acceptance:** W3-03 and W3-04 remain
  In Progress; new RBAC evidence does not resolve them.
- **W6-04 remains dependent on W6-02.**
- Generic error UX consistency, latent display/query
  normalization, exhaustive endpoint/database permutations and owner live
  review are explicitly not implemented in this focused evidence correction.
- No architecture/schema/dependency change; existing ADRs 0009, 0010, 0019
  and 0035 remain authoritative.

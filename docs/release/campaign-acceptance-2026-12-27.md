# Campaign acceptance and release evidence — 2026-12-27

## Provenance

Candidate main: `9a312b01b683f75c6d9516873ebca155d3659a27`.
Acceptance: `958146935ab8eb93214b2d45fd8d6deb1d834447`,
Actions run `52094343061`, artifact `17969289428`.

`git merge-base 9581469 origin/main` returns the candidate main SHA.
`git diff --name-status origin/main 9581469` contains only the added
`.github/workflows/campaign-browser.yml` and modified
`infrastructure/scripts/campaign-browser.mjs`. The latter fixes interpolation
in a browser selector. The former builds the existing application and runs
synthetic tests; neither changes runtime application source or build inputs.
`git diff --exit-code origin/main 9581469 -- apps packages package.json package-lock.json`
is empty. Therefore the hosted evidence covers the candidate application;
non-ancestry in the opposite direction did not invalidate it.

## Visual review

The downloaded artifact contains exactly **23 PNGs**, matching its manifest:
dashboard, initial builder, and Analytics detail at six widths, plus loading,
readiness rejected/ready, launch dialog and launch rejection.
All 23 were opened for visual inspection.

Findings:

- Builder field styling was lost: label, unbordered input and hint ran together.
  Restored existing field classes, including schedule/retry fields.
- At tablet widths the campaign table squeezed headings together. Restored
  its existing scrollable minimum width. Mobile card value columns now share
  available space rather than reserving a fixed seven-rem label column.
- At 768px the workspace name was obscured by the sidebar. Constrained desktop
  topbar context and enabled workspace-name ellipsis.
- Call History search had no accessible name. Added one.
- Backend rejection was rendered behind the active launch modal. Added an
  alert inside the modal and strengthened unit/browser assertions.
- Full-page modal captures distorted fixed-position overlays after scrolling.
  Modal evidence now captures the viewport.

Expanded browser coverage walks all five builder steps at all six widths and
captures the separate Call History tab at all six widths. Analytics is covered
by the six detail captures plus an explicitly named desktop capture. Expected
fresh-run total: **60 PNGs**. These are synthetic UI checks, not production
calling or billing acceptance.

Local expanded browser assertions passed before the final retry-unit text and
modal screenshot refinements. Hosted results and final visual review must be
recorded before release acceptance is complete.

## Production evidence and policy

Live HTTPS health returned `status: ok`, `environment: production`, version
`eb5f0c21df4179c9e042b3fee137cf763735b8c1`, PostgreSQL up and Redis up
at `2026-12-27T18:48:41.821Z`.

The deployed and candidate migration trees have no differences. This proves
source parity, not the actual applied ledger or absence of failed migrations.
No production credentials were searched for or extracted. The inspected
storage/nginx diagnostic workflows do not query the PostgreSQL migration ledger.
An authorized operator must provide a sanitized read-only ledger/checksum and
failed-migration report, plus current memory and four-process health evidence.

Read-only storage diagnostics run **52155062913** was dispatched on main with
rollback SHA `c3aa7a06f05017f567b4b7e95344e20877fb8358`; it is awaiting
production environment approval. Historical run `51516785738` recorded 36G
available disk, 10,182,983 free inodes and that rollback READY release on
December 24. These historical measurements are not current capacity proof.

Repository visibility is public; `DEPLOYMENT_READY` repository variable is true.
The production environment allows only main and requires `benjatruevine`.
The active main ruleset requires PRs and six status checks: lint/typecheck/Prisma,
unit, E2E, production build, disposable PostgreSQL migration rehearsal and
production-baseline campaign migration rehearsal. No bypass actors are configured.

Operative requirements remain exact-current-main successful push CI, reviewed
migration manifest, capacity checks, valid READY recovery release, release review
including backup/recovery evidence, explicit deployment authorization and protected
environment approval. `deploy.mjs` invokes Prisma migrate deploy even when there
are no new migration files. Until live ledger parity is verified, a no-op cannot
be certified. If parity is confirmed, there is no new SQL to approve; pending SQL
would require the existing migration-specific review and recovery gates.
Proposed ADR 0044 adds no requirement to this assessment.

## Verification and command record

In execution order, the work used:

1. `git merge-base`, `git diff`, artifact enumeration/manifest reads — source
   equivalence and 23-file inventory confirmed.
2. Local browser attempts — initially missing Next dependency files, then a stale
   local build without Analytics tabs. Pinned Node 24.19.0 `npm ci` succeeded;
   default Node 26 installation was correctly rejected by engine validation.
3. `npm run build:packages`, web build, browser baseline — passed after rebuilding.
4. Expanded browser assertions — caught scroll-position assumptions and an
   unnamed Call History input; corrected, without dropping assertions.
5. Live health GET and GitHub read-only environment/ruleset/variable queries —
   results above. First `git fetch origin main` failed transiently; retry passed.
6. `gh workflow run storage-diagnostics.yml ...` — queued protected run above.
7. `npm run lint` — initially failed on an agent-created UTF-16 inspection file.
   Moved that scratch file outside the repository; rerun passed with one existing
   `canLaunch` hook-dependency warning.
8. Focused web campaign tests — 3 files, 33 tests passed.
9. `npm run typecheck` — passed across workspaces.
10. `git diff --check` — passed, with Windows line-ending conversion warnings.
11. `npm run build` — packages/API/worker/web passed; Admin failed restoring its
    pre-existing local Turbopack cache (missing `.sst` files). Not a full-build pass.
12. `npm test` — failed: one API HTTP test timed out; six shared Redis tests and
    teardown failed because local Redis was unavailable. Web passed all 605 tests,
    Admin 217 and worker 141. No tests were skipped or weakened. The existing Redis
    unit suite's infrastructure dependency conflicts with AGENTS.md's unit-test
    rule; it was reported rather than changed in this release-acceptance scope.
13. `npm run test:campaigns:browser` — expanded six-width flow passed locally.

No production deployment or merge was performed. W1-10 and W6-03 remain
deferred/incomplete; PR #367 and ADR 0044 are not part of this work.
**DEPLOYMENT_READY: NO** pending completed release acceptance, current operational
evidence, any authorized merge's exact-main CI, and explicit deployment approval.

# W8-01 Rollback Readiness

## Existing implementation

- Deployment and rollback script: `infrastructure/scripts/deploy.mjs`.
- Runbook: `docs/runbooks/production-deployment.md`.
- Release and migration plans: `docs/release/rc1-deployment-plan.md`, `docs/release/rc1-migration-plan.md`.
- Tests: `infrastructure/scripts/deploy.spec.ts`.

## Supported capabilities

- Identification of currently deployed release.
- Identification of a known-good previous release.
- Release-directory layout and atomic PM2 switching.
- Automatic rollback on failed activation.
- Post-rollback health verification.
- Migration skip during rollback.
- Preservation of secrets and persistent data.

## Limits

- Rollback changes code only.
- SQL applied by a forward migration is not reversed.
- Database restoration requires separate authorization.
- No production rollback rehearsal for the current candidate SHA is evidenced.

## Required before acceptance

- Record the prior READY SHA.
- Rehearse or verify rollback in the approved environment.
- Acknowledge that SQL is not reversed.
- Attach evidence to the release gate.

## BILL-002 closure evidence — 2026-12-15

The owner-authorized read-only production inspection recorded:

- Active SHA `28415d9ddd090f3642e09b73a57d8a17d7cce512`.
- Previous distinct READY candidate
  `54620c6279a96209f95abd9422df5b215d3ca940-1797324653765`.
- Eleven READY release directories, including duplicate directories for some
  SHAs.

Repository inspection confirms that `deploy.mjs` requires exactly one READY
directory matching a rollback SHA. Duplicate READY directories make the
rollback selector refuse the operation rather than choosing ambiguously. This
is an infrastructure retention follow-up; no release was deleted and no
rollback was executed.

The remaining compatibility requirement is unchanged: a previous application
release must be compatible with the schema after all forward migrations,
because code rollback skips migrations and does not reverse SQL. A production
rollback rehearsal was intentionally not performed during BILL-002 closure.

## BILL-003 exact-SHA deployment evidence — 2026-12-16

- Active production SHA:
  `0ac460fab1b03d9fdc5943e3210b191714480b3a`.
- Immediately preceding successful deployment SHA:
  `9dad68fd6ec57101f50f74148b38e051b371ae63`
  ([run 49705402396](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49705402396)).
- Exact-SHA deployment:
  [run 49707567653](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49707567653).
  The deployment passed all hosted gates, capacity checks, reviewed migration
  step, activation, health/version verification and PM2 state save.
- A repository comparison found no Prisma migration-directory delta between the
  active SHA and the preceding SHA, so the preceding application has the same
  migration-directory set for a code-only rollback assessment.
- Read-only storage diagnostics
  [run 49709858774](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49709858774)
  confirmed the current symlink points to the active release and reported 29%
  disk usage, 69 GB available, and 9% inode usage. The workflow listed release
  directories but did not inspect each `READY` marker, so exact uniqueness of
  the `9dad68` rollback candidate remains unverified.
- The storage diagnostics workflow now has a read-only `rollback_sha` input
  (defaulting to `9dad68fd6ec57101f50f74148b38e051b371ae63`) and enumerates every
  `READY` marker, requiring exactly one matching release directory whose marker
  contains the candidate SHA. A new hosted run is required before this evidence
  can be claimed.
- No release was deleted, no PM2 service was restarted, no migration was
  reversed, and no rollback was executed. The application-only rollback limit
  remains: SQL and financial history are not undone.

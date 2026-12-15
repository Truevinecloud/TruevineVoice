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

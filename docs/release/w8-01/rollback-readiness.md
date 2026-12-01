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

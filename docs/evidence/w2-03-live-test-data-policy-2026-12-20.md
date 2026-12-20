# W2-03 live test data policy — implementation evidence

Date: 2026-12-20
Baseline: `origin/main` at `6b610387ee8723978cc6f458e81567cc952b39b6`

## Result

The controlled test-data policy is implemented and the workplan is reconciled
to **In Progress**. It is not accepted as Complete because no owner-signed
production fixture operation or live acceptance evidence exists.

The production rollout remains disabled by default and requires action-specific
private approvals, the exact active release, the database fingerprint, the
preserved-admin scope, the approved synthetic isolation tenant and the pinned
owner key. The executor refuses unrelated existing accounts or organizations,
does not send mail, and does not perform calls, SMS, payments or wallet
mutations.

This change adds `provision --dry-run`. It performs the complete target,
conflict, identity, credential and fixture-window preflight without writing
users, organizations, contacts or audit rows. A committed batch remains
idempotent and a later `disable` action suspends only the ten provenance-bound
managed accounts, revokes sessions and retains synthetic records and audit
history.

## Verification

- `npm run rollout:test-accounts -- inventory` passed and returned the eleven
  named fictional identities plus the inventory digest only.
- `npm run test:production-rollout` passed: 41 focused tests.
- `npm run test:production-rollout:e2e` passed: 3 real PostgreSQL + HTTP
  tests, including the actual no-write dry-run assertion.
- `npm run test:rbac-003` passed: 583 authorization and tenant-boundary tests.
- `npm run test:rbac-012:qa` passed: 11 disposable E2E files and 218 tests.
- `npm test` passed with the explicit loopback Redis URL
  `redis://127.0.0.1:56379`; the shared Redis suite passed all 29 tests and
  deployment static checks passed. POSIX-only db-verify and backup runtime
  commands reported their established Windows skips.
- `npm run lint` passed.
- `npm run typecheck` passed.
- `npm run prisma:validate` passed with two pre-existing `SetNull` relation
  warnings.
- `npm run build` passed for packages, API, worker, web and Admin.
- `git diff --check` passed.

## Remaining acceptance limits

- Local Docker infrastructure is healthy: the existing loopback PostgreSQL
  service is on 55432 and Redis is on 56379. The initial Redis failure was a
  missing explicit `REDIS_URL`, not a code or container failure.
- The disposable PostgreSQL/HTTP rehearsal created and dropped only uniquely
  named test databases. The pinned tenant-isolation QA database was also
  created, migrated, tested and dropped. No development or production records
  were used.
- The repository does not contain the signed MVP specification sections 23–24.
- No owner signature, exact production release approval, production database
  fingerprint, foreign synthetic tenant UUID or custodian authorization has
  been supplied.
- No production connection, account creation, tenant creation, contact
  creation, sign-in acceptance, provider call, SMS, payment, wallet mutation,
  cleanup or protected deployment was performed.

W2-03 still requires the signed owner decision in the
[unsigned approval package](../w2-03-owner-approval-package-2026-12-20.md),
protected deployment, authorized production dry-run, authorized fixture
operation and live evidence for sign-in, tenant-boundary denial and
stale-session rejection before the workplan may move to Complete.

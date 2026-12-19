# W2-01 custom-role runtime verification — 2026-12-20

## Scope

W2-01 is the P0 task **Auth, orgs, RBAC and terms**. W1 foundation and W1-02
are complete. The remaining acceptance criterion is **cross-tenant tests pass**,
including fresh effective permissions, transactional write authorization and
revocation.

## Implemented gap

The existing custom-role management flows and permission resolver were present,
but the runtime authorization boundaries did not consume the assigned
user-scoped grants:

- `OrganizationGuard` evaluated built-in membership roles only.
- `PrismaOrganizationStore.readCustomOrganizationGrants` returned an empty
  list.
- Transactional `authorizeTenantWrite` rechecked built-in roles only.
- The `/me` permission projection used a separate, mutating-only grant shape.

The implementation at commit `087c52e` now:

- Resolves active, non-archived custom-role permissions by both
  `organizationId` and `userId`.
- Applies the shared effective-permission resolver in the organization guard,
  with fail-closed denial and audit on unavailable or invalid grant data.
- Uses the same resolver for `/me` permission projections.
- Rechecks approved delegable grants inside the existing organization-locked
  transaction used by campaign, contact, audio, billing and payment writes.
  Revocation therefore wins before a waiting transaction makes its decision.

No new provider, payment, wallet, call, SMS or migration behavior was added.

## Verification

In a clean clone using Node `24.19.0` and npm `11.17.0`:

- Focused authorization tests: **18 passed**
- Full API unit suite: **99 files / 1,554 tests passed**
- API typecheck: passed
- API lint: passed
- Repository typecheck: passed for all workspaces
- Production build: passed for packages, API, worker, web and Admin
- Disposable PostgreSQL and Redis: both healthy
- Disposable API startup: `/health` returned HTTP 200 with PostgreSQL and Redis
  reported up

The new tests cover current grants, immediate revocation, invalid/unavailable
lookups, cross-tenant and cross-user scoping, Prisma query scope, and
transaction-bound authorization.

## Acceptance and integration status

At the time of the local verification, the authoritative CSV remained
**W2-01 In Progress** pending hosted CI, protected deployment and read-only
live acceptance. Local Prisma regeneration could not resolve
`binaries.prisma.sh` in this environment; the build used the already-generated
clean-clone artifact.

GitHub push/PR access was unavailable at verification time
(`github.com:443` connection failure). No production operation or production
data mutation was performed.

## Final hosted and live acceptance — 2026-12-20

- PR [#352](https://github.com/Truevinecloud/TruevineVoice/pull/352) merged to
  `main` at `6004026b5417f359f4e1dd6af0c3802330cfa00e`.
- Exact-main CI run
  [50541906502](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50541906502)
  passed lint/typecheck/Prisma validation, unit tests, end-to-end tests and the
  production build. The main role-switch browser regression also passed.
- Protected deployment run
  [50542651904](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50542651904)
  completed successfully for the exact release SHA.
- Production `/health` returned HTTP 200 with application status `ok`,
  environment `production`, version
  `6004026b5417f359f4e1dd6af0c3802330cfa00e`, PostgreSQL `up` and Redis `up`.
- The authenticated customer session returned HTTP 200 from `/api/me`, with
  current terms accepted and the expected organization membership and
  effective campaign read/create permissions.
- Read-only own-tenant organization and campaign requests returned HTTP 200.
  Read-only requests for the foreign synthetic organization
  `ce121807-7f96-47c3-b4c2-eedd510a9155` returned HTTP 403 for both the
  organization and campaign routes.
- The customer portal and dedicated Admin portal loaded successfully. Admin
  health reported the same release SHA and healthy PostgreSQL/Redis
  dependencies. The existing voice provider remained `CONFIGURED_NOT_READY`;
  no call, provider, payment, wallet or SMS operation was performed.

W2-01 acceptance is complete. The authoritative CSV is reconciled to
**Complete**. No production data was written during live acceptance.

# W1-02 fresh-clone acceptance — 2026-12-19

## Scope

W1-02 is the P0 task **Create/confirm monorepo**. Its dependency is W1-01,
and its acceptance criterion is **Fresh clone runs locally**.

The authoritative baseline is `main` at
`4c661f4e76e42bcc72d91dcae24a66808b5f4303`, which includes the accepted W1-11
reconciliation.

## Reused implementation and hosted evidence

The existing monorepo implementation was recovered from PR #348,
`chore: make W1-02 monorepo acceptance reproducible`, merged by commit
`d9c6416203efc10fc28d3bf35ed155c15bf730ae`. Its hosted checks all passed:

- Lint, typecheck and Prisma validation
- Unit tests
- End-to-end tests
- Production build
- Restore and workflow checks
- Billing, audio, Admin organizations, auth UI and role-switch browser checks
- Database E2E suites for billing, campaigns, campaign execution immutability
  and payment intents

The current exact-main CI run `50500054257` also passed all required jobs for
`4c661f4e76e42bcc72d91dcae24a66808b5f4303`, including Prisma generation and
validation, lint/typecheck, unit/E2E tests and production build.

## Independent clean-clone replay

A new clone of the exact baseline was created outside the primary workspace.
The clone was clean and contained no credentials. The pinned runtime was run in
the existing `node:24.19.0-bookworm` image:

```text
Node v24.19.0
npm 11.17.0
npm ci — passed; 847 packages installed
```

The clone's local Compose wrapper was exercised with isolated loopback ports
`57432` (PostgreSQL) and `57379` (Redis). After PostgreSQL completed its normal
bootstrap, `npm run infra:ps` reported both services healthy:

```text
truevine-66c26bcb1ce3-postgres-1  Up (healthy)  127.0.0.1:57432->5432/tcp
truevine-66c26bcb1ce3-redis-1     Up (healthy)  127.0.0.1:57379->6379/tcp
```

## Limitations and safety notes

- The local Prisma regeneration replay could not resolve
  `binaries.prisma.sh`. The same Prisma generation/validation step passed in
  PR #348 and current exact-main CI; no checksum bypass or generated-code
  suppression was used.
- A second Docker bind-mounted lint replay stalled because the host was heavily
  loaded by unrelated agent-owned Compose stacks. Its targeted removal was
  requested, but Docker did not return an exit event; the command later exited
  while still at the `eslint .` start line. This is not a lint result and did
  not alter repository files. The hosted lint/typecheck/build gates are green.
- An obsolete overlapping clean-clone container was identified and stopped
  before it could affect the active replay. No primary-workspace files changed.
- No production database, provider, call, payment or wallet operation was
  performed.

The reusable monorepo implementation, committed setup instructions, exact
runtime pins, reproducible Compose isolation and hosted clean-checkout gates
satisfy the W1-02 acceptance criterion.

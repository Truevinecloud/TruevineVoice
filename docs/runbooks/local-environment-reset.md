# Local environment reset runbook

## Purpose

Reset a disposable local development environment without touching production data.

## Preconditions

- Docker Compose is available.
- No production credentials are present in the local `.env`.
- All work to preserve has been committed or is intentionally disposable.

## Procedure

1. Stop services: `npm run infra:down`.
2. Remove volumes: `npm run infra:reset`.
3. Start dependencies: `npm run infra:up`.
4. Generate Prisma client: `npm run prisma:generate`.
5. Apply migrations in the disposable database: `npm run prisma:migrate:deploy`.
6. Run targeted tests: `npm run test --workspace @truevine/api -- health.service.spec.ts`.

## Evidence to record

- Compose status from `npm run infra:ps`.
- Migration status from `npm run prisma:migrate:status`.
- Test command and result.

## Prohibited use

Do not run this against any non-disposable database or production host.

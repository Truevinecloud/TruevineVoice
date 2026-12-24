# Database migrations

Prisma stores one folder per migration in this directory.

| Migration                     | Introduces                                                 |
| ----------------------------- | ---------------------------------------------------------- |
| `20261014042915_tenancy_core` | `organizations`, `memberships`, `MembershipRole` (tenancy) |
| `20261021120000_call_persistence` | Existing `contacts`, campaign recipients and call history |
| `20261022120000_contacts_groups_import_w2_02` | Additive contact management fields, groups and resumable imports |
| `20261220090000_campaign_activation_idempotency` | Durable organization-scoped activation request keys |
| `20261223190000_platform_tariff_creator` | Separate platform actor provenance from tenant membership provenance on voice tariffs |

W2-02 extends the existing `contacts` table; it does not recreate or replace the
campaign contact model. Its migration is listed in the W2-02 release-candidate
reviewed migration manifest after the disposable migration rehearsal and
database-backed acceptance tests passed. Production application still requires
current backup and isolated-restore evidence, plus the supervised deployment
gates. Money rules (AGENTS.md 6-7) and idempotency (AGENTS.md 9) remain separate
from this task.

```
npm run prisma:migrate:dev -- --name <descriptive_name>
```

Rules that apply to every migration in this repository:

- Never hand-edit an already-applied migration. Add a new one instead.
- Never reset or drop a database that holds data you did not create.
- Review the generated SQL before applying it anywhere that is not disposable.
- Schema changes must remain backward compatible with the currently deployed
  application version (expand/contract), so that deploys and migrations can
  happen independently.

## Production

**Adding a migration blocks production deployment until it is reviewed.**
`assertReviewedMigrations` in `infrastructure/scripts/deploy.mjs` refuses to
deploy a tree whose migrations directory is not an exact match for the reviewed
migration manifest. The check is intentional.

The reviewed SQL, backward-compatibility argument, rollback and supervised
execution plan for `20261014042915_tenancy_core` are in
[ADR 0006](../../../../docs/adr/0006-tenancy-core-schema.md). Read it before
changing the interlock. Applying a migration is a supervised operator action
performed from a controlled environment with a rehearsed backup, never a CI side
effect and never against a database you did not create.

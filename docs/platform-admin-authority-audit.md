# Platform authority audit: voice tariffs

- Date: 2026-12-13
- Branch: `fix/platform-owner-admin-authority`
- Decision record: [ADR 0033](adr/0033-platform-tariff-administration.md)

## Reported defect

`PLATFORM_OWNER` opening the production Voice Tariffs page was told
"Your role cannot create or manage tariffs."

## Root cause

Two checks disagreed, and neither was wrong in isolation:

| Layer     | Check                                                                                    | Result for Platform Owner |
| --------- | ---------------------------------------------------------------------------------------- | ------------------------- |
| Admin UI  | `/me` membership for the organization must include `billing:update`                      | No membership → denied    |
| API read  | `GET /admin/organizations/:id/tariffs` accepts `platform:billing:read`                   | Allowed                   |
| API write | `POST .../tariffs` and `PATCH .../status` require `OrganizationGuard` + `billing:update` | Denied                    |

`PLATFORM_OWNER` normally holds no customer membership by design
(ADR 0019), and no platform-scoped tariff write permission existed. The
read/write split was therefore an authorization-architecture defect, not a
rendering defect.

## Authority model after the correction

| Path                                                                 | Guard                       | Permission                                    | Membership needed                                    |
| -------------------------------------------------------------------- | --------------------------- | --------------------------------------------- | ---------------------------------------------------- |
| `GET /admin/organizations/:id/tariffs`                               | Session, CSRF in controller | `billing:read` **or** `platform:billing:read` | Read: no for platform billing readers; yes otherwise |
| `POST /admin/organizations/:id/tariffs`                              | Session, Organization, CSRF | `billing:update` + current terms              | Yes                                                  |
| `PATCH /admin/organizations/:id/tariffs/:tariffId`                   | Session, Organization, CSRF | `billing:update` + current terms              | Yes                                                  |
| `PATCH /admin/organizations/:id/tariffs/:tariffId/status`            | Session, Organization, CSRF | `billing:update` + current terms              | Yes                                                  |
| `POST /platform/billing/organizations/:id/tariffs`                   | Session, Platform, CSRF     | `platform:billing:write`                      | No                                                   |
| `PATCH /platform/billing/organizations/:id/tariffs/:tariffId`        | Session, Platform, CSRF     | `platform:billing:write`                      | No                                                   |
| `PATCH /platform/billing/organizations/:id/tariffs/:tariffId/status` | Session, Platform, CSRF     | `platform:billing:write`                      | No                                                   |

Platform mutations record audit events with `scope = PLATFORM` and the real
operator as actor. The target organization is explicit in the path: malformed
is 400, unknown is 404, suspended is 403. `OrganizationGuard` was not changed.

## Role capability matrix (voice tariffs)

| Capability                   |                   PLATFORM_OWNER                   | BILLING_ADMIN |           Other platform roles           | Organization OWNER/BILLING | Other organization roles |
| ---------------------------- | :------------------------------------------------: | :-----------: | :--------------------------------------: | :------------------------: | :----------------------: |
| View tariffs                 |                         ✓                          |       ✓       | only via another granted read permission |             ✓              |       BILLING only       |
| Create draft                 |                         ✓                          |       ✗       |                    ✗                     |             ✓              |            ✗             |
| Edit draft                   |                         ✓                          |       ✗       |                    ✗                     |             ✓              |            ✗             |
| Approve draft                |                         ✓                          |       ✗       |                    ✗                     |             ✓              |            ✗             |
| Revoke approved              |                         ✓                          |       ✗       |                    ✗                     |             ✓              |            ✗             |
| Activate separately          |                    unsupported                     |  unsupported  |               unsupported                |        unsupported         |       unsupported        |
| Archive/retire beyond revoke |                    unsupported                     |  unsupported  |               unsupported                |        unsupported         |       unsupported        |
| Tariff history view          | unsupported (rows are listed; no history timeline) |  unsupported  |               unsupported                |        unsupported         |       unsupported        |
| Pricing configuration editor |    unsupported (fields are entered per tariff)     |  unsupported  |               unsupported                |        unsupported         |       unsupported        |

`BILLING_ADMIN` deliberately does not receive tariff write authority: a tariff
changes what every future call costs a tenant, which is a commercial decision,
whereas `platform:billing:refund` corrects one wallet balance.

## Platform module review

Method: every `@RequirePlatformPermission(...)` declaration in
`apps/api/src` was compared with the registry, and the Admin navigation was
compared with the permission each page's API requires.

| Area              | UI entry                     | Declared platform permissions                                           | Finding                                                                    |
| ----------------- | ---------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Operations        | `/`                          | `platform:operations:read/write`, `platform:tenant:read/suspend`        | Consistent with registry and nav                                           |
| Support           | `/support`                   | `platform:support:read`, `diagnostics`, `access`, `platform:audit:read` | Consistent                                                                 |
| Technical         | `/technical`                 | `platform:technical:read`, `platform:audit:read`                        | Read-only by ADR 0015; consistent                                          |
| Voice providers   | `/settings/voice-providers`  | `platform:technical:write`                                              | Owner-only; `TECHNICAL_ADMIN` is read-only, so no inconsistency            |
| Audit             | `/auditor`                   | `platform:audit:read`                                                   | Consistent; Auditor is read-only                                           |
| Billing           | `/billing`                   | `platform:billing:read`, `platform:billing:refund`                      | Consistent                                                                 |
| Voice tariffs     | `/organizations/:id/tariffs` | `platform:billing:read`, `platform:billing:write`                       | **Inconsistent before this change; corrected**                             |
| Platform Admins   | `/platform-admin`            | `platform:admin:manage`                                                 | Owner-only; consistent                                                     |
| Payments settings | `/settings/payments`         | `platform:payments:read/configure`                                      | Owner-only; nav is gated by payments read                                  |
| Email settings    | `/settings/email-providers`  | `platform:email:read/configure`                                         | Owner-only; reachable because only Owner holds payments read as well today |

No other verified authorization inconsistency was found. The Settings nav is
gated by `platform:payments:read` while the section also contains email and
voice-provider pages; today only `PLATFORM_OWNER` holds any of those
permissions, so no role is wrongly admitted or excluded. A future role with
email authority but not payments authority would need the nav split, and that
is recorded here rather than pre-emptively built.

## Verification

- `packages/auth`: full unit suite (permission registry holder assertions).
- `apps/api`: controller, service, route-guard and effective-permission specs;
  full unit suite.
- `apps/admin`: authority-resolution and draft helpers via Vitest; production
  Next.js build.
- `eslint` on every changed file; `tsc --noEmit` for auth, api and admin.
- Production acceptance is separate and read-only where it inspects data.

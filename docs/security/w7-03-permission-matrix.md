# W7-03 Permission Matrix (authoritative, code-derived)

Source of truth: `packages/auth/src/permissions.ts` (reviewed code, not DB rows). This matrix is derived from the registry; any change must be a registry diff + tests.

## Customer (organization) roles

| Permission | OWNER | ADMIN | CAMPAIGN_MANAGER | BILLING | VIEWER |
|---|:---:|:---:|:---:|:---:|:---:|
| organization:read | Y | Y | Y | Y | Y |
| organization:update | Y | Y | N | N | N |
| ownership:transfer | Y | N | N | N | N |
| member:read | Y | Y | N | N | Y |
| member:invite | Y | Y | N | N | N |
| member:update | Y | Y | N | N | N |
| member:remove | Y | Y | N | N | N |
| invitation:read | Y | Y | N | N | N |
| invitation:revoke | Y | Y | N | N | N |
| campaign:read | Y | Y | Y | N | Y |
| campaign:create | Y | Y | Y | N | N |
| campaign:update | Y | Y | Y | N | N |
| campaign:delete | Y | Y | Y | N | N |
| campaign:launch | Y | Y | Y | N | N |
| campaign:pause | Y | Y | Y | N | N |
| campaign:resume | Y | Y | Y | N | N |
| campaign:cancel | Y | Y | Y | N | N |
| audio:read | Y | Y | Y | N | Y |
| audio:create | Y | Y | Y | N | N |
| contact:read | Y | Y | Y | N | N |
| contact:create | Y | Y | Y | N | N |
| contact:update | Y | Y | Y | N | N |
| contact:import | Y | Y | Y | N | N |
| billing:read | Y | N | N | Y | N |
| billing:update | Y | N | N | Y | N |
| wallet:read | Y | N | N | Y | N |
| reporting:read | Y | Y | Y | N | Y |

Notes:
- ADMIN deliberately lacks `ownership:transfer`, `billing:*`, `wallet:read`.
- BILLING can see org name only for context; no members/campaigns.
- VIEWER is read-only (no mutating org permissions).
- Custom-role delegable allowlist (only): `organization:read`, `campaign:read`, `campaign:create`, `campaign:delete`, `audio:read`, `contact:read`, `contact:create`, `reporting:read`. Sensitive permissions are not delegable.

## Platform roles

| Permission | PLATFORM_OWNER | OPERATIONS_ADMIN | BILLING_ADMIN | SUPPORT_ADMIN | TECHNICAL_ADMIN | AUDITOR |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| platform:tenant:read | Y | Y | N | Y | N | Y |
| platform:tenant:suspend | Y | Y | N | N | N | N |
| platform:operations:read | Y | Y | N | N | N | Y |
| platform:operations:write | Y | Y | N | N | N | N |
| platform:billing:read | Y | N | Y | N | N | N |
| platform:billing:refund | Y | N | Y | N | N | N |
| platform:support:read | Y | N | N | Y | N | Y |
| platform:support:diagnostics | Y | N | N | Y | N | N |
| platform:support:access | Y | N | N | Y | N | N |
| platform:technical:read | Y | N | N | N | Y | N |
| platform:technical:write | Y | N | N | N | N | N |
| platform:audit:read | Y | N | N | Y | Y | Y |
| platform:admin:manage | Y | N | N | N | N | N |
| platform:payments:read | Y | N | N | N | N | N |
| platform:payments:configure | Y | N | N | N | N | N |

Notes:
- `platform:admin:manage` (role assignment/revocation) is PLATFORM_OWNER only.
- TECHNICAL_ADMIN holds `platform:technical:read` but NOT `platform:technical:write` (write reserved for PLATFORM_OWNER).
- TECHNICAL_ADMIN's `platform:audit:read` is restricted by guard to the technical audit route (not general/support audit endpoints).
- SUPPORT_ADMIN has diagnostics/support access but no billing refund/write, no admin manage, no tenant suspend.
- AUDITOR is read-only across tenant/ops/support/audit read surfaces; no mutations.
- Platform membership does NOT grant customer organization membership (enforced by OrganizationGuard membership lookup).

## Separation invariants (must hold)

- Organization and platform permission namespaces are disjoint (type + runtime tests).
- Customer OWNER/ADMIN never satisfy PlatformGuard (no platform role).
- OrganizationGuard requires a real membership in the path org; platform role alone is insufficient.
- A user with memberships in two orgs gets independent roles per org (no cross-org bleed).
- Owner/admin cannot delegate permissions they do not hold and cannot delegate peer/owner role (subset + strictly downward).

## Endpoint-to-permission mapping (representative, verified by code inspection)

| Surface | Representative endpoints | Required permission/guard |
|---|---|---|
| Org read/update | GET/PATCH /organizations/:organizationId | organization:read / organization:update + OrganizationGuard |
| Members/invitations | /organizations/:organizationId/members*, /invitations* | member:*/invitation:* + OrganizationGuard + Csrf on mutations |
| Ownership transfer | POST /organizations/:organizationId/ownership/transfer | ownership:transfer + Csrf |
| Campaigns | /organizations/:organizationId/campaigns* | campaign:* + OrganizationGuard |
| Contacts/groups/imports | /organizations/:organizationId/contacts*, contact-groups*, contact-imports* | contact:* + OrganizationGuard |
| Audio | /organizations/:organizationId/audio-assets* | audio:read/create + OrganizationGuard |
| Billing/wallet | /organizations/:organizationId/billing*, /wallet* | billing:*/wallet:read |
| Reporting | /organizations/:organizationId/reports* | reporting:read |
| Platform admin | /platform/admin/* | platform:admin:manage + SessionGuard+PlatformGuard(+Csrf) |
| Platform billing | /platform/billing/* | platform:billing:* + PlatformGuard |
| Platform operations | /platform/operations/* | platform:operations:* + PlatformGuard |
| Platform support | /platform/support/* | platform:support:* + PlatformGuard |
| Platform technical | /platform/technical/* | platform:technical:* + PlatformGuard |
| Platform audit | /platform/audit/* | platform:audit:read + PlatformGuard |

(Exact per-route mapping is enforced by decorators in controllers; see source.)

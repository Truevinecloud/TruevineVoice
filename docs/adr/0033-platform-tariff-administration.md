# ADR 0033: Platform tariff administration authority

- Status: accepted
- Date: 2026-12-13

## Context

The production Voice Tariffs page told `PLATFORM_OWNER` that "Your role cannot
create or manage tariffs", even though the same role could open the page and
read the tariffs.

Two independent checks disagreed:

1. **Admin UI.** The page derived write access only from `/me` memberships and
   `billing:update`. A Platform Owner usually has no customer membership, so
   the check produced `false` by construction.
2. **API.** `GET /admin/organizations/:organizationId/tariffs` deliberately
   accepts `platform:billing:read` without a membership, but create and status
   routes used `OrganizationGuard` with `@RequireOrganizationPermission('billing:update')`.
   Platform authority alone could therefore read tariffs and never administer
   them, and no platform-scoped write permission existed to express the intent.

That read/write split contradicts the purpose of the platform billing area. It
is an authorization-architecture defect, not a UI defect: hiding or showing a
button would not change who the API permits.

## Decision

1. Add `platform:billing:write` to the platform permission registry. Only
   `PLATFORM_OWNER` holds it. `BILLING_ADMIN` keeps `platform:billing:read` and
   `platform:billing:refund`: a tariff changes what every future call costs a
   whole tenant and is a commercial decision, while a wallet adjustment
   corrects one balance.
2. Add platform-scoped tariff mutation routes under
   `/platform/billing/organizations/:organizationId/tariffs`, guarded by
   `SessionGuard`, `PlatformGuard` and `CsrfGuard`, requiring
   `platform:billing:write`. No customer membership is consulted.
3. Leave customer-organization routes membership-only with
   `billing:update` and current terms acceptance. `OrganizationGuard` is not
   taught to accept platform authority, and platform permissions never appear
   on customer routes.
4. Both authorities call the same `VoiceTariffService`, so request validation,
   overlap checks, status transitions and audit evidence cannot diverge.
5. Platform mutations write audit events with `scope = PLATFORM` and the real
   operator's user id as actor. The tenant is recorded as the subject; no
   tenant member is substituted for the operator.
6. The organization is always named explicitly. A malformed id is a 400, an
   unknown id a 404 and a suspended organization a 403, on both reads and
   writes.
7. Draft editing is available to both authorities. `APPROVED` and `REVOKED`
   tariffs remain immutable: a pricing correction is a new tariff with its own
   effective window, so historical pricing and settled records are untouched.
8. The Admin UI derives write authority from either `platform:billing:write`
   or a membership `billing:update`, and sends the mutation to the route that
   matches the authority it is acting under.

## Alternatives rejected

- **Fix only the UI.** The API would still refuse the action; the message would
  merely be more accurate.
- **Let `OrganizationGuard` accept platform authority.** This would erase the
  separation ADR 0019 establishes between tenant and platform authority and
  make every customer route reachable by a platform role.
- **Give the Platform Owner a customer membership.** Platform authority must
  not depend on, or be disguised as, tenant identity.
- **Grant the write to `BILLING_ADMIN` without a product decision.** The
  existing role is documented as billing read and wallet adjustment; widening
  it silently is exactly the privilege creep the registry is designed to make
  visible.

## Consequences

- No schema or migration change. The new audit action is
  `organization.tariff.updated`, alongside the existing
  `organization.tariff.created` and `organization.tariff.status_changed`.
- Regression coverage: exact permission holders, platform/customer route
  declarations and guards, platform audit scope, suspended/unknown/malformed
  organization targets, immutable approved tariffs and UI authority resolution.
- Existing wallet ledger, idempotency, campaign activation pricing checks,
  emergency stops and provider safeguards are unchanged.
- Platform module review: every `@RequirePlatformPermission` declaration names a
  registered `PlatformPermission`, and no platform route is guarded by an
  organization permission. The tariff split above was the only verified
  inconsistency where an implemented interface action was refused to the
  platform role meant to administer it.
- Deliberately unsupported and not stubbed: a separate submit state,
  activation distinct from approval, archive/retire beyond `REVOKED`, a tariff
  history view, a pricing configuration editor and customer self-service
  tariff management. The implemented lifecycle remains
  `DRAFT -> APPROVED -> REVOKED`.

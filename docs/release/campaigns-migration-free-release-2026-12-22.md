# Campaigns migration-free release dependency review

**Date:** 2026-12-22  
**Candidate branch:** `release/campaigns-migration-free-candidate`  
**Baseline:** `fa114b7daa51407b7cce590a687f5429974c2012`  
**Status:** Prepared for independent review; not deployed

## Decision

Campaign preparation and review can be released independently of the pending
campaign activation idempotency migration and W1-10 backup activation. This
candidate is based on the last pre-activation-migration Campaigns commit and
contains only the compatible web redesign, read-only reporting surfaces,
synthetic browser regression, and a fail-closed API boundary.

The candidate contains no new Prisma migration and no schema change. It exposes
the planned Start, Schedule and Confirm launch controls as disabled guidance
only. It does not activate a campaign, create a recipient snapshot, enqueue a
job, place a call, or create a charge.

## Release comparison snapshot

- The live production `/health` endpoint reported
  `fa114b7daa51407b7cce590a687f5429974c2012` on 2026-12-22. The successful
  protected deployment was GitHub Actions run `50604750332` for that exact SHA.
- The candidate baseline is the same `fa114b7daa51407b7cce590a687f5429974c2012`;
  this candidate's new changes have not been deployed.
- Current `origin/main` is
  `c3aa7a06f05017f567b4b7e95344e20877fb8358`. It includes the activation
  idempotency service changes and the
  `20261220090000_campaign_activation_idempotency` migration, so it is not the
  migration-free candidate.

## Dependency analysis

| Surface                                          | Candidate status                                | Dependency                                                                                                                                                                        |
| ------------------------------------------------ | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tailwind/design system improvements              | Included                                        | Existing Next.js/Tailwind classes and CSS only.                                                                                                                                   |
| Campaign dashboard redesign                      | Included                                        | Existing `GET /organizations/:organizationId/campaigns`; filtering, paging and summary are client-side.                                                                           |
| Campaign creation wizard                         | Included                                        | Existing DRAFT `POST`/`PATCH` Campaign contract.                                                                                                                                  |
| Audio player and preview                         | Included                                        | Existing organization-scoped audio asset list and private content route; no upload or provider call.                                                                              |
| Audience selection                               | Included                                        | Existing organization-scoped contact-group list and W3-03 audience-group references.                                                                                              |
| Schedule interface                               | Included as saved preparation                   | Existing `scheduledAt` field is stored on a DRAFT. There is no scheduler or execution request.                                                                                    |
| Launch confirmation interface                    | **Visible but disabled**                        | Start, Schedule and Confirm launch remain visible for workflow continuity, but cannot submit. The API returns `409 campaign_activation_unavailable` before any execution work.    |
| Analytics and call logs                          | Included read-only                              | Existing reporting endpoints and existing call/ledger tables. No write or new schema dependency is introduced; missing/invalid data remains fail-closed in the reporting adapter. |
| Backend API compatibility                        | Compatible with deployed pre-migration contract | The candidate uses existing Campaign, audio, contact-group and analytics routes. The only API behavior change is an explicit fail-closed response for activation routes.          |
| `20261220090000_campaign_activation_idempotency` | **Excluded**                                    | Its `campaign_executions.idempotency_key` column, unique index and check constraint are not present in this candidate.                                                            |

## Why W1-10 is separate

W1-10 governs operational backup custody, off-host retention, credential
revocation, restore readiness and acceptance. Those controls are mandatory for
production deployment and commercial operation, but they are not required to
render or save a tenant-scoped DRAFT using already deployed schema contracts.
The candidate therefore does not change W1-10 status or bypass its deployment
gate.

The activation migration remains a separate workstream. It must receive the
required exact-head independent review and record provenance before any future
activation-capable release is considered. No approval is inferred by this
candidate.

## Compatibility safeguards

- Campaign creation and editing remain DRAFT-only.
- Readiness checks return estimates and never materialize recipients.
- The activation and scheduling API handlers fail closed before invoking the
  activation service.
- No frontend request is made to `/activate` or `/schedule`.
- The synthetic browser regression asserts visible disabled launch controls and
  zero activation/schedule requests, in addition to checking desktop/mobile
  layouts and read-only analytics.
- Existing provider, tariff, wallet, emergency-stop, migration and deployment
  safeguards remain in force.

## Verification plan

Focused checks for this candidate:

```text
npm run lint
npm run typecheck
npm test --workspace @truevine/web -- campaigns
npm run test:rbac-003
npm run test:campaigns:browser
git diff --check
```

The browser command uses only disposable synthetic fixtures. It never calls a
provider, mutates production data, charges a wallet, or applies a migration.

## Remaining blockers

1. Independent review and protected approval of this candidate are required.
2. W1-10 remains **In Progress**: credential revocation, approved off-host
   custody, lock readback, PostgreSQL preflight, first backup, restore drill and
   owner acceptance remain outstanding.
3. Activation remains unavailable until its migration provenance and all
   mandatory deployment gates are complete.
4. Approved tariffs, provider activation and authenticated production Campaigns
   acceptance remain unavailable; W3-03 remains **In Progress**.

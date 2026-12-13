# Phase D management requirement matrix

Date: 2026-12-13

This matrix distinguishes repository evidence from hosted and production
evidence. A feature is not production-accepted merely because its source and
unit tests exist.

## Customer-user and membership management

| Requirement | Status | Evidence |
|---|---|---|
| Search and view customer users | Implemented and tested | `apps/api/src/platform-admin/platform-user.store.ts`; `/platform/admin/customer-users`; Admin `/users`; API typecheck and focused tests |
| Suspend/reactivate customer users | Implemented and tested | Transactional status mutation, owner safeguards, identity audit; `platform-user.store.ts` |
| Revoke customer sessions | Implemented and tested | Durable session update and identity audit; `/customer-users/:id/sessions/revoke` |
| Initiate password reset and email verification | Implemented and tested | Hashed single-use tokens only; delivery uses existing messaging contracts |
| View all memberships | Implemented and tested | User projection includes organization name, built-in role and active custom roles |
| Invite into an organization | Implemented and tested | Existing invitation token/hash/TTL contract reused; `/customer-users/invite` |
| Change non-owner organization role | Implemented and tested | Composite organization/user lookup, transaction and audit |
| Remove membership | Implemented and tested | Organization lock and last-owner safeguard |
| One identity across organizations | Existing functionality reused | Global `User`, composite `Membership` key and projection |
| Customer profile editing | Partially implemented | API exists; dedicated Admin form is not yet exposed |

## Platform-administrator management

| Requirement | Status | Evidence |
|---|---|---|
| Directory/search | Existing functionality reused | `/platform/admin/roles`, `/platform/admin/users`; `platform-admin-ui.tsx` |
| Invite/assign approved platform roles | Implemented and tested | Dedicated identity-scoped `PlatformAdminInvitation`, seven-day single-use token, role preview, acceptance, resend/revoke and delivery state |
| Edit permitted information | Implemented and tested | `/platform/admin/users/:id` profile update, Platform Owner target check and audit |
| Suspend/reactivate | Implemented and tested | Existing transactional store and last-owner protection |
| Revoke sessions | Implemented and tested | `/platform/admin/users/:id/sessions/revoke` |
| Remove administrative access | Existing functionality reused | Role revoke route and last-owner protection |
| Effective permissions | Existing functionality reused | Registry-backed `operatorContext` and role catalog |
| Administrative audit history | Existing functionality reused | `/platform/audit/audit` and Admin Auditor UI |

## Roles and permissions

| Requirement | Status | Evidence |
|---|---|---|
| Create/edit customer roles | Existing functionality reused | Customer role pages and `CustomRoleService` |
| Duplicate customer roles | Implemented and tested | Tenant-scoped duplicate endpoint, copied permissions, audited action |
| Assign/revoke and view assignments | Existing functionality reused | Assignment routes, role detail page and authorization tests |
| Archive/restore unused roles | Implemented and tested | Nullable archival fields, migration, assigned-role refusal and restore without reassignment |
| Prevent archived assignment/effective permissions | Implemented and tested | Archived roles excluded from default listing and rejected by mutable/authorization paths |
| Grouped permission selection/search | Existing functionality reused | `ROLE_CATEGORIES`, grouped checkboxes and search in create/edit forms |
| Effective preview | Partially implemented | Role and current-operator previews exist; per-user cross-organization preview/history UX remains |
| Platform custom roles | Blocked by approved architecture | Platform roles remain fixed registry roles; no second platform custom-role system introduced |

## UI and safety

| Requirement | Status | Evidence |
|---|---|---|
| Accessible dialogs and confirmation | Implemented and tested | Admin `ModalDialog`; customer `ConfirmDialog` |
| Loading/error/empty/success states | Implemented | Admin user/role pages and existing management screens |
| Responsive 320–1920px layouts | Partially verified | Responsive CSS and production builds; hosted browser screenshots for the new Phase D screens remain pending |
| Read-only production acceptance | Blocked | Requires owner-authenticated protected deployment and isolated fixtures |

## Evidence boundary

Local typechecks, builds, focused tests and lint are repository evidence only.
Hosted CI for commit `6380185a09ea1f8c55ae1aabd5252b637952c760` passed on PR
`#278`, including lint/typecheck/Prisma validation, production build, unit and
end-to-end/security suites, migration rehearsals, and browser regressions.
Protected deployment approval, production disk remediation,
backup-recovery verification, authenticated production inspection and desktop/
mobile screenshots remain required before a Phase D PASS. The responsive row
above remains pending because the hosted browser suites did not exercise the
new Phase D management screens.

## Governance and deployment evidence

The repository currently has no classic branch-protection record for `main`
(`GET /branches/main/protection` returns 404). It does have an active
`AuthorisedCI/CD` ruleset targeting `refs/heads/main`, but that ruleset requires
zero approving reviews and permits a repository-role bypass. The `production`
environment has a branch-policy rule and a required reviewer rule for
`benjatruevine`; its deployment workflow requires an exact full main SHA,
successful main-push CI, `DEPLOYMENT_READY=true`, explicit dispatch
authorization and protected environment approval.

Recommended owner-approved hardening (not changed by this PR):

- require at least one independent approving review, stale-review dismissal and
  conversation resolution;
- require the complete CI status set before merge;
- restrict direct pushes and ruleset bypass to a separately approved
  break-glass path;
- prevent self-review for the production environment; and
- retain exact-SHA deployment and migration/backup gates in the protected
  workflow.

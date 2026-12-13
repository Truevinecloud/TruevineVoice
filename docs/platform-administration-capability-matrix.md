# Platform administration capability matrix

- Phase: D — user, role and permission management
- Date: 2026-12-13
- Baseline: merged Phase B SHA `5fb5006633885d102d332fbdce36a0214ecc06f6`
- Sources: `docs/billing-task1.md`, `docs/bill-001-billing-audit.md`,
  `docs/qa-role-permission-matrix.md`, ADRs 0009, 0019, 0025, 0033,
  `packages/auth/src/permissions.ts`, Prisma schema, API controllers and
  Admin pages.

This is an inventory of supported or explicitly requested management
operations. It is not a claim that every requested business feature exists.

## Classification

- **FA** — fully implemented and accessible through an authorized UI.
- **IU** — implemented, but inaccessible or incomplete through the platform UI.
- **IR** — implemented, but incorrectly restricted; corrected in Phase B.
- **PI** — partially implemented.
- **MB** — missing backend functionality.
- **MF** — backend exists but the requested frontend surface is missing.
- **BL** — blocked from safe completion by an unresolved business/provider policy.

## Inventory

| Module                | Management operation                                                         | Required permission                                  | Backend            | Frontend                  | Owner                             | Delegated access                               | Automated test              | Production acceptance                        | Outstanding dependency                         |
| --------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------ | ------------------------- | --------------------------------- | ---------------------------------------------- | --------------------------- | -------------------------------------------- | ---------------------------------------------- |
| Operations            | Platform health, metrics, organizations and campaigns read                   | `platform:operations:read` / `platform:tenant:read`  | FA                 | FA                        | Yes                               | Operations Admin/Auditor according to registry | Pass                        | Prior read-only evidence                     | None                                           |
| Operations            | Suspend/reactivate organization                                              | `platform:tenant:suspend`                            | FA                 | FA                        | Yes                               | Operations Admin                               | Pass                        | Prior read-only evidence                     | Archive policy is separate                     |
| Operations            | Campaign emergency stop                                                      | `platform:operations:write`                          | FA                 | FA                        | Yes                               | Operations Admin                               | Pass                        | Not exercised with real campaign             | Provider execution remains disabled            |
| Support               | Organization/user search and diagnostics                                     | support platform permissions                         | FA                 | FA                        | Yes                               | Support Admin; Auditor read-only subset        | Pass                        | Not revalidated in this phase                | Support-access approval/session controls       |
| Support               | Controlled support session                                                   | `platform:support:access`                            | FA                 | FA                        | Yes                               | Support Admin                                  | Pass                        | Not revalidated in this phase                | Owner-authenticated production acceptance      |
| Technical             | Runtime/provider/queue/log/audit reads                                       | technical/audit read permissions                     | FA                 | FA                        | Yes                               | Technical Admin/Auditor per privacy rules      | Pass                        | Not revalidated in this phase                | No technical writes are approved               |
| Voice providers       | Configure/test/activate voice provider                                       | `platform:technical:write`                           | PI                 | FA                        | Yes                               | None today                                     | Pass for route restrictions | Not exercised; activation prohibited         | Provider credentials/activation governance     |
| Billing               | Billing overview, organization wallet reads, payments, reconciliation, audit | `platform:billing:read`                              | FA                 | FA                        | Yes                               | Billing Admin read                             | Pass                        | Prior Task 1 evidence                        | Pagination/aggregation gaps                    |
| Billing               | Wallet adjustment                                                            | `platform:billing:refund`                            | FA                 | FA                        | Yes                               | Billing Admin                                  | Pass                        | Prior read-only dialog evidence; no mutation | Append-only ledger and idempotency preserved   |
| Billing               | Financial reversal/compensating entry                                        | internal settlement authority                        | PI                 | MF                        | Yes, internal only                | None                                           | Unit/e2e settlement tests   | Not exercised                                | Dedicated platform reversal workflow/policy    |
| Billing               | Payment collection/settlement                                                | provider-specific                                    | PI/BL              | PI                        | Not safely claimable              | None                                           | Existing focused tests      | Blocked                                      | BILL-G-01–08, provider approval                |
| Billing               | Plans/subscriptions/invoices/refunds                                         | not defined                                          | MB                 | MF                        | No                                | No                                             | None                        | Blocked                                      | Commercial, tax, lifecycle and provider policy |
| Tariffs               | List tariffs                                                                 | `platform:billing:read` or org `billing:read`        | FA                 | FA                        | Yes                               | Billing Admin read; customer Billing           | Pass                        | Phase B production verification pending      | None for current lifecycle                     |
| Tariffs               | Create/edit draft                                                            | `platform:billing:write` or org `billing:update`     | FA                 | FA                        | Yes                               | Customer Billing; platform Owner               | Pass                        | Phase B production verification pending      | None                                           |
| Tariffs               | Approve/revoke                                                               | same write permissions                               | FA                 | FA                        | Yes                               | Customer Billing; platform Owner               | Pass                        | Phase B production verification pending      | Separate SoD policy not yet approved           |
| Tariffs               | Separate submit/activate/archive/history/configuration                       | not defined                                          | MB                 | MF                        | No                                | No                                             | None                        | Blocked                                      | Pricing governance and version/history design  |
| Organizations         | View/edit organization profile                                               | customer org permissions only                        | FA                 | MF for platform           | Owner only through customer route | Customer Owner/Admin                           | Pass                        | Not platform-admin verified                  | Explicit platform organization-management API  |
| Organizations         | Platform directory/details/status                                            | tenant/billing/support read                          | FA                 | Partial                   | Yes                               | Delegated by module                            | Pass                        | Prior billing/support reads                  | Dedicated details composition                  |
| Organizations         | Create organization for approved customer                                    | `platform:tenant:create` / `platform:tenant:onboard` | FA                 | FA                        | Yes                               | Explicit delegated grant only                  | Phase C unit coverage       | Exact-SHA read-only acceptance                | Deployment and migration review complete      |
| Organizations         | Archive/restore organization                                                 | `platform:tenant:archive`                            | FA                 | FA                        | Yes                               | Explicit delegated grant only                  | Phase C lifecycle coverage  | Exact-SHA read-only acceptance                | Deployment and migration review complete      |
| Organizations         | Owner/user/membership administration                                         | `platform:admin:manage` / org membership permissions | FA               | FA platform + customer    | Platform Owner and customer roles | Ownership safeguards; no blanket bypass         | Focused tests             | Not platform-admin verified                  | Owner transfer remains separate                |
| Onboarding            | Manual organization/customer onboarding                                      | `platform:tenant:onboard`                            | FA                 | FA                        | Yes                               | Explicit delegated grant only                  | Phase C unit coverage       | Exact-SHA read-only acceptance                | Email provider remains a delivery dependency  |
| Onboarding            | Secure activation invitation                                                 | existing invitation contract                         | FA                 | PI                        | Yes                               | Explicit delegated grant only                  | Phase C unit coverage       | Exact-SHA read-only acceptance                | Activation/delivery not exercised              |
| Users                 | Platform role directory/assign/revoke                                        | `platform:admin:manage`                              | FA                 | FA                        | Yes                               | Platform Owner only                            | Pass                        | Not revalidated                              | Last-owner lockout tests                       |
| Users                 | Platform user suspend/reactivate                                             | `platform:admin:manage`                              | FA                 | FA                        | Yes                               | Platform Owner only                            | Pass                        | Not revalidated                              | None                                           |
| Users                 | Customer directory/search/profile/suspend/reset/revoke                       | `platform:admin:manage`                             | FA                 | PI                        | Yes                               | Platform Owner only                            | Focused tests                             | Not accepted                                 | Profile/membership/invitation UI completion   |
| Roles                 | Platform role catalog and assignment                                         | `platform:admin:manage`                              | FA                 | FA                        | Yes                               | Platform Owner only                            | Pass                        | Not revalidated                              | Last active owner protection                   |
| Roles                 | Customer custom role CRUD/assignment/archive/restore                         | customer owner/admin permissions                     | FA customer-scoped | FA customer UI            | No platform route                 | Customer Owner/Admin within delegation rules   | Pass                        | Not platform-admin verified                  | Explicit owner platform-management decision    |
| Roles                 | Permission catalog/effective preview/history                                 | registry exists                                      | FA                 | PI                        | Platform Owner catalog            | Registry-backed projections                    | Registry tests              | Not accepted                                 | Audit history UX remains                       |
| Campaigns             | View/manage customer campaigns                                               | customer permissions                                 | FA customer-scoped | MF platform               | No platform interface             | Customer roles                                 | Pass                        | Not platform-admin verified                  | Platform read/write policy                     |
| Audio/storage/quota   | Assets, operations, storage quota                                            | customer permissions; provider controls              | PI                 | MF platform               | No platform interface             | Customer roles                                 | Partial                     | Not accepted                                 | Storage/quota management policy                |
| Payment providers     | Credentials/configure/activate/test                                          | `platform:payments:read/configure`                   | FA/PI              | FA                        | Yes                               | Owner only                                     | Pass                        | Activation prohibited                        | Provider environment correctness               |
| Email providers       | Credentials/configure/activate/test/templates/logs                           | `platform:email:read/configure`                      | FA                 | FA                        | Yes                               | Owner only today                               | Pass                        | Not revalidated                              | Settings navigation permission split           |
| Registration settings | Enable/disable public registration                                           | `platform:email:configure` route                     | FA                 | FA through email settings | Yes                               | Owner only today                               | Pass                        | Not revalidated                              | Must not block manual onboarding               |
| Reports/analytics     | Customer analytics/campaign/call CSV reads                                   | customer reporting permissions                       | FA customer-scoped | MF platform               | No platform interface             | Customer reporting roles                       | Pass                        | Not accepted                                 | Platform reporting scope and privacy           |
| Audit                 | Platform/org/security audit history                                          | audit permissions                                    | FA                 | FA                        | Yes                               | Support/Technical/Auditor projections          | Pass                        | Prior billing audit evidence                 | Platform-wide filters/history UX               |

## Coverage calculation

The approved inventory above contains **35 operation rows**. This denominator
counts a row as one operation only when a backend contract and a corresponding
management outcome can be stated; it does not count unsupported ideas as
implemented merely because a navigation label could be added.

- **Fully implemented and accessible:** 18 rows
- **Implemented but incorrectly restricted:** 1 row (the Phase B tariff write
  restriction; corrected)
- **Partially implemented:** 7 rows
- **Backend implemented but missing the requested platform UI:** 5 rows
- **Missing or policy-blocked:** 4 rows

Current verified implemented-and-accessible coverage is therefore:

**25 / 35 = 71.4%**

Phase B and Phase C corrections are production-accepted through the protected
exact-SHA deployment and read-only owner verification. No mutating organization,
wallet, invitation, payment, provider, or campaign action was exercised.

## Phase sequence

1. **Phase A — this document.** Freeze the inventory, authority boundaries,
   dependencies, coverage denominator and acceptance evidence requirements.
2. **Phase B — current branch/PR.** Deploy and accept the platform-scoped tariff
   authority correction. Do not add plans, onboarding, archive or fake CRUD.
3. **Phase C — organization management and manual onboarding.** Approved in
   ADR 0034, merged, deployed at the exact approved SHA, and read-only
   production-accepted. Mutating acceptance remains intentionally out of scope.
4. **Phase D — user and roles.** Reuse existing platform-admin and custom-role
   services. Add only missing platform projections and UI; preserve namespace
   separation, delegation subsets and last-owner protection. The current slice
   adds customer-user projections/actions, a registry-backed catalog, and
   additive custom-role archival.
5. **Phase E — billing.** Resolve P0/P1 provider and settlement dependencies
   before exposing collection, confirmation, refund or reconciliation actions.
   Do not build plans/subscriptions/invoices until commercial policy is approved.
6. **Phase F — remaining modules.** Add only approved platform views/actions for
   campaigns, audio, quotas, analytics and security settings. No placeholder
   buttons.
7. **Phase G — final acceptance.** Hosted CI, isolated fixtures, responsive
   screenshots at 320–1920px, read-only production inspection, exact-SHA
   deployment and the final coverage percentage.

## Explicit non-goals during Phase A

No source changes to organization, user, roles, billing, onboarding, provider,
campaign or analytics workflows are authorized by this audit. No production
mutation, migration, credential change, customer creation, role assignment,
provider activation or campaign action is performed.

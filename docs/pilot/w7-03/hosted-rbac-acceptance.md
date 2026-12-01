# W7-03 hosted RBAC and tenant-isolation acceptance

Evidence snapshot, 1 December 2026 EAT. Reviewed main f3ea8a6a20abf9a253df55227a9d0aa83a10197d. Active hosted assessment only. Live acceptance remains In Progress per owner instruction.

## Workplan and ownership

The historical authoritative CSV (5fef2a3:Truevine_Voice_MVP_Workplan_v4.csv) records W7-03 as P0, QA/Security, dependent on W6-05, with Live environment and v5.2 Security reference. Its description is cross-organization and prohibited-action testing for every customer and platform role, including customer denial at Platform Admin. Acceptance requires all denial cases to pass, and any cross-tenant failure blocks release. The CSV records Not Started. This assessment does not alter the CSV. The actual specification text was unavailable.

The owner assigned hosted QA subject to coordination. No focused W7-03 branch/worktree or open PR was found before creating qa/w7-03-hosted-acceptance. The private assignment roster was not available. W6-05 implementation remains outside this QA assignment. The campaign activation preparation worktree was preserved.

W6-05 is P0, dependent on W5-05, with Live/Admin acceptance for least-privilege tests and immutable audit evidence. The historical CSV records Not Started. Current main contains the platform permission catalog, runtime role guards, sensitive-action audit logic and immutable database audit checks. Hosted coverage proves useful portions of the dependency, so read-only assessment of those hosted results can proceed. A successful run does not establish role-by-role Live/Admin acceptance. Open PRs #129 and #131 are separate release work and do not establish dependency completion.

## Customer permission matrix

The catalog is packages/auth/src/permissions.ts. Catalog permissions still require a corresponding guarded route.

| Role | Granted scope relevant to this assessment | Key exclusions |
|---|---|---|
| OWNER | Entire organization permission catalog, including membership, ownership, contacts/imports, audio, campaigns/reports, billing and wallet. | Platform permissions derive separately. |
| ADMIN | Organization settings, membership/invites, campaign permissions, audio read/create, contact read/create/update/import and report read. | Ownership transfer, billing, wallet and owner-only grants. |
| CAMPAIGN_MANAGER | Organization read, campaign permissions, audio read/create, contact read/create/update/import and report read. | Membership administration, org settings writes, ownership, wallet and billing. |
| BILLING | Organization read, billing read/update and wallet read. | Campaign, contact, audio, membership and reporting access. |
| VIEWER | Organization, member, campaign, audio and report read. | Mutations, contact operations, wallet and billing. |

Pricing currently appears in campaign preflight under campaign:update. Report/export access follows its controller guard. Custom delegation is constrained by its own policy. Existing launch permission does not imply an implemented launch endpoint.

## Platform permission matrix

| Role | Granted scope | Key exclusions |
|---|---|---|
| PLATFORM_OWNER | Entire platform permissions catalog. | Tenant access still requires an applicable tenant guard, membership or an explicit platform workflow. |
| OPERATIONS_ADMIN | Tenant read/suspend and operations read/write. | Billing, credentials, role administration and support diagnostics grants. |
| BILLING_ADMIN | Platform billing read/refund. | Operations, provider configuration and platform role administration. |
| SUPPORT_ADMIN | Tenant metadata, support lookup, scoped diagnostics/access and audit read. | General tenant writes, operations authority and financial mutations. |
| TECHNICAL_ADMIN | Technical and audit read. | Technical write, credential changes and financial administration. |
| AUDITOR | Tenant, operations, support metadata and audit read. | Mutations and tenant-content support diagnostics. |

Provider configuration, rotation and financial controls need route-specific evidence. Scope controlled support independently of ordinary tenant membership. Do not extend role grants for acceptance.

## Coverage and evidence limits

| Area | Existing evidence | Outstanding acceptance |
|---|---|---|
| Tenant settings, identifier and nested-resource tampering | Tenant-isolation E2E checks anonymous/nonmember behavior, multiple organizations, path/body/query isolation and unchanged foreign state. | Map each implemented role to allow/deny outcomes on each applicable route. |
| Contacts, groups, imports, audio, campaigns | Tenant E2E exercises foreign IDs, nested groups, real synthetic contact/import/audio rows, and campaign mutation boundaries. Campaign manager HTTP and audio E2E provide complementary coverage. | Complete per-role browser role-switch coverage and trace authenticated foreign audio-stream evidence separately from metadata. |
| Recipients, execution and call records | Tenant E2E exercises composite tenant links, immutable nested relationships and forged job/webhook rejection. | Document endpoint applicability where customer routes do not exist. |
| Reports, exports, wallet, ledger and billing | Billing E2E and tenant suite cover ledger/history, scoped payment intents, revocation and idempotency. The route-guard suite checks permissions on declared organization routes. | Compile explicit cross-tenant reports and export evidence. Verify all applicable read/export surfaces with both synthetic organizations. |
| Sessions, permissions, CSRF and delegation | Route metadata tests require session and CSRF guards. Authorization suites cover session lifecycle and live authorization checks, including revocation. Existing examples cover custom role delegation. | Complete traceability of anonymous, invalid, expired, revoked, suspended and removed-member cases across both browser boundaries. |
| Platform and sensitive audit | Existing HTTP/E2E suites include role separation, scoped emergency-stop, synthetic provider credentials, safe denial, actor/target, correlation, redaction, and immutable audit rows. | Confirm route-specific role evidence for historical metrics, provider rotation, user administration, financial operations and audit views in the approved acceptance procedure. |

No new security defect was confirmed by this evidence review. Absence of a mapped test is a coverage gap. It does not establish a defect or permission to broaden access.

## Hosted results and deployment

- Exact-main CI passed unit, E2E, lint, typecheck, Prisma validation and production build. Job logs confirm 56 permission tests, 63 tenant-isolation E2E tests and 30 sensitive-audit E2E tests. The disposable security remediation step ran the tenant-isolation and sensitive-audit suites again. [CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46582587162)
- Browser regression passed. Its scope is the existing customer Audio Library and campaign flow, including synthetic session behavior. It does not cover the complete W7-03 browser matrix. [Browser regression](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46582587221)
- Production remained on e44d17edb388571a3189e482eeffffbeb052f93a with API, PostgreSQL and Redis healthy. A separate deployment run had a stale release input and was refused before activation. No W7-03 deployment or live security probe was performed. [Production baseline](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46574690215) · [Stale input refusal](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46583141727)

Live/manual acceptance requires the approved W6-05 role/route matrix, explicitly authorized accounts for both tenant and platform boundaries, and an owner-approved procedure that identifies allowed read checks, audit evidence and how to avoid production side effects. Coordinate QA ownership before adding focused hosted coverage. W6-05 and W7-03 are not signed off.

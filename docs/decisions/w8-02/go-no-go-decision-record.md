# W8-02 go/no-go decision record

## Status and authority

| Field                | Value                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Task                 | W8-02 — Go/no-go + V1 backlog                                                                                                      |
| Authorized status    | **In Progress**                                                                                                                    |
| Record type          | Preliminary advisory decision record                                                                                               |
| Baseline             | Latest verified `main` at `97bd8790307e1286ec53133f0e5c73e9ccedf619`; active production `6a36014f381d83353f476f99942b071747afaffb` |
| Evidence cut-off     | 2026-11-30; live health probe at `2026-11-30T13:14:02.514Z`                                                                        |
| Dependency           | W7-02 unresolved (`Not Started`, no pilot metrics report)                                                                          |
| Decision distinction | Current pilot authorization, final pilot outcome assessment and internal engineering testing are assessed separately               |
| Specification        | §§34–36 authoritative text unavailable; framework below follows the approved assignment brief only                                 |
| Final authorization  | Project Owner only                                                                                                                 |

This record does not authorize a launch. It does not mark W8-02 complete. It makes no claim of full §§34–36 compliance because authoritative specification text remains unavailable. W7-02 metrics are generated **through** controlled pilot activity; they are required to evaluate pilot outcomes and later commercial readiness, not as a prerequisite before the pilot may begin.

## Decision classifications used

| Classification                           | Meaning                                                                                                                                                               |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GO                                       | All mandatory launch gates are satisfied by sufficient acceptance evidence.                                                                                           |
| CONDITIONAL GO                           | A narrowly defined activity may proceed under documented restrictions; mandatory safety, financial, privacy and operational controls are satisfied for that activity. |
| NO-GO                                    | Mandatory launch requirements remain unresolved, evidence is insufficient, or unacceptable operational, security, financial or customer risks exist.                  |
| DECISION PENDING — insufficient evidence | Required evidence has not been produced; no launch classification can be responsibly issued yet. Current operational posture remains restricted.                      |

## Separation of evidence layers

| Layer                      | Current finding                                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Engineering implementation | Substantial implementation exists across auth, RBAC, campaigns, audio, billing, telephony, observability, backup and deployment. Much of it is code/test evidence only.                                            |
| Automated testing          | Current `main` at `97bd879...` has green CI run `46425805498`; build, lint/typecheck/Prisma validation and unit tests passed. The earlier `c282baa...` failure is historical and was a backup inventory assertion. |
| CI/CD deployment           | Latest successful production deployment is `6a36014f...`; deployment attempt `8164666476` for `c282baa...` failed and no deployment for `97bd879...` was found.                                                    |
| Production availability    | Public `/health` returned `status=ok`, `environment=production`, `version=6a36014f...`, with PostgreSQL and Redis up. Production availability is not equivalent to accepted release readiness.                     |
| Manual acceptance          | No accepted W7-01 pilot campaign, W7-02 metrics report, W8-01 release gate signature, live call, production restore drill, or live alert-delivery acceptance found.                                                |
| Pilot validation           | W7-01 documents real pilots as not onboarded; all pilot register statuses pending. W7-02 has no evidence.                                                                                                          |
| Commercial readiness       | No approved production tariff, live top-up provider, reconciled customer spend, or cost-per-reached-contact evidence.                                                                                              |

## Decision summary

| Readiness level                                          | Classification                               | Decision rationale                                                                                                                                                                                                                                                     | Mandatory conditions before reassessment                                                                                                                                                                                     | Residual risks if forced early                                                                                                                     |
| -------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Internal engineering testing                          | **CONDITIONAL GO**                           | Restricted engineering validation can use disposable environments and existing code/tests. This is not customer-facing and does not depend on unresolved launch gates. Internal testing is not launch authorization.                                                   | No real customer data; no live provider or billable operation; no production deployment from an unaccepted SHA; isolate fixtures; record defects.                                                                            | Unverified code paths may be mistaken for release readiness; disposable results may not predict production behaviour.                              |
| 2a. Controlled pilot — current operational authorization | **NO-GO**                                    | W7-01 has no real onboarded organizations or campaigns. Safety, security, financial, privacy and operational gates are not accepted, and Project Owner authorization for the pilot is absent. W7-02 metrics are not available and are not required before pilot start. | W7-01 readiness evidence; pilot-specific W8-01 gate; applicable email, provider, tariff, payment-exclusion, restore, monitoring, tenant, terms and consent controls; enforced governance; Project Owner pilot authorization. | Customer harm, undelivered invitations/resets, unauthorised spend, inaccurate billing, failed recovery, unproven consent handling.                 |
| 2b. Controlled pilot — final outcome assessment          | **DECISION PENDING — insufficient evidence** | This assessment evaluates what happened during a real pilot. It cannot be made before pilot activity generates evidence. W7-02 is the instrument for that outcome evidence.                                                                                            | Real pilot activity completed; W7-02 report accepted; customer safety and financial evidence reviewed; Project Owner outcome decision.                                                                                       | Premature claims of pilot success or failure from synthetic/non-customer testing.                                                                  |
| 3. Limited commercial launch                             | **NO-GO**                                    | Customer-facing commerce requires financial integrity, provider dispatch, tariff approval, payment reconciliation, support readiness and accepted operational controls. None is sufficiently evidenced.                                                                | Close applicable P0 launch blockers in `v1-backlog.md`; complete and accept one controlled pilot; accept W7-02 and W8-01; enforce governance; resolve credential-exposure concern.                                           | Double debit or unpriced calls, unresolved refunds/reversals, provider credential exposure, lack of support recourse, regulatory/consent exposure. |
| 4. General production availability                       | **NO-GO**                                    | Mandatory acceptance evidence is broadly absent; governance remains permissive; the latest verified production release trails `main`; authoritative specification sections are missing.                                                                                | All mandatory gates verified and accepted; exact candidate SHA deployed successfully; §§33–36 resolved and mapped; owner final authorization.                                                                                | Reputational, financial, security and operational failure at scale.                                                                                |

## Supporting evidence for the decision

### Current verified baseline

- GitHub repository API confirms `Truevinecloud/TruevineVoice`, public, default branch `main`.
- `git ls-remote` and GitHub commits API confirm `main` at `97bd8790307e1286ec53133f0e5c73e9ccedf619`, commit date `2026-11-30T13:10:55Z`.
- Public `/health` returned `version=6a36014f381d83353f476f99942b071747afaffb` at `2026-11-30T13:14:02.514Z`.
- GitHub compare API shows `main` is four commits ahead of the active production release: PRs #166, #165, #163 and #168.
- GitHub deployments API confirms deployment `8160655713` for `6a36014f...` succeeded at `2026-11-30T09:15:46Z`; no later successful production deployment was found.
- GitHub deployments API confirms deployment `8164666476` for `c282baa...` failed at `2026-11-30T11:39:24Z`; no deployment for `97bd879...` was found.
- GitHub check-runs API confirms run `46425805498` for `97bd879...` completed successfully at `2026-11-30T13:14:37Z`.
- Historical CI run `46411053539` for `c282baa...` failed because a backup test reported `volume inventory missing`; PR #168 corrected the inventory implementation and current `main` CI is green.

### Dependency and pilot evidence

- Workplan W7-02 remains `Not Started`; acceptance is `Pilot report complete`; no report found.
- `docs/pilot/w7-01/pilot-acceptance-register.md` states PILOT-001 through PILOT-005 are planned slots, not onboarded organizations; all statuses pending.
- `docs/pilot/w7-01/pilot-readiness-assessment.md` states overall `NO-GO`, Section 33 missing, pilot organizations not identified, and owner authorization pending.
- No evidence was found for activation, time-to-value, top-up conversion, repeat use, spend, cost per reached contact or support burden. These are recorded as `Evidence unavailable — pending W7-02`.

These metrics are produced by real controlled pilot activity. Their absence is not a reason to postpone a properly authorized pilot indefinitely; it is a reason to keep the pilot's final outcome assessment pending. W7-01 readiness and applicable safety, security, financial, privacy and operational gates determine whether a pilot may begin. W7-02 determines how its outcomes are evaluated and whether later commercial steps are justified.

### Safety, financial and operational evidence

- `docs/release-blockers.md` records no configured email provider; password reset and invitations do not work in production.
- `docs/runbooks/first-controlled-voice-call.md` is `prepared, NOT executed`; no live call acceptance.
- `docs/release/rc1-integration-matrix.md` records no provider credential, callback key, voice dispatch or live call activation in the RC evidence window.
- `apps/worker/src/reliability/dispatch-cost-policy.ts` fails closed when no approved tariff exists.
- `docs/payments/mtn-airtel-verified-contract-plan.md` is documentation only; no live payment activation, provider collection, callback, reconciliation or wallet-credit path is evidenced.
- `docs/w6-03-restore-drill.md` states no actual production backup restoration has been executed; W1-10 remains unaccepted.
- `docs/w6-04-resource-review.md` states W6-02 is not production-accepted and that all upgrade thresholds are proposals until owner-approved.
- `docs/governance/rc1-governance-recommendations.md` plus live GitHub API checks show required CI checks absent, zero required approvals, Admin `always` ruleset bypass, RC/release branches unprotected, production environment `can_admins_bypass=true`, `prevent_self_review=false`, secret scanning disabled, no CODEOWNERS, and open PR #131 with credential-like paths by filename only.

## Open issue register (stage-specific)

A P0 classification does not mean the issue blocks every launch stage. The stage column states where the issue primarily applies.

| ID   | Issue                                                                         | Severity                        | Current classification                                   | Primary stage affected                                         |
| ---- | ----------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------- |
| B-01 | W7-02 pilot metrics report missing and unaccepted                             | P0                              | Evidence unavailable                                     | Pilot outcome and commercial decisions; not pilot start        |
| B-02 | W7-01 real pilots and campaigns not evidenced                                 | P0                              | Implemented but not accepted / evidence unavailable      | Pilot start                                                    |
| B-03 | Authoritative §§33–36 unavailable                                             | P0                              | Evidence unavailable                                     | Final W8-02 acceptance; pilot rules only if §33 governs        |
| B-04 | Historical `c282baa...` CI failure; current `main` CI green but not deployed  | P0                              | Historical failure resolved; deployment evidence missing | Release candidate acceptance                                   |
| B-05 | Governance controls permissive                                                | P0                              | Currently verified open                                  | Pilot start and above                                          |
| B-06 | Production email transport unconfigured                                       | P0                              | Currently verified open in current-main documentation    | Pilot start if invitations/reset are used                      |
| B-07 | Africa’s Talking production activation and live-call acceptance absent        | P0                              | Implemented but not accepted / evidence unavailable      | Pilot start if voice campaigns are used                        |
| B-08 | Approved production tariff absent; dispatch cost policy fails closed          | P0                              | Currently verified open                                  | Pilot start for paid voice; commercial launch                  |
| B-09 | Live MTN/Airtel top-up collection and reconciliation absent                   | P0                              | Implemented but not accepted / evidence unavailable      | Commercial launch; pilot only if paid top-ups are in scope     |
| B-10 | Production backup activation and restore drill not accepted                   | P0                              | Implemented but not accepted                             | Commercial launch; pilot if customer data recovery is required |
| B-11 | W6-02 production acceptance and live alert delivery absent                    | P0                              | Currently verified open                                  | Pilot start and above                                          |
| B-12 | W8-01 release gate not signed                                                 | P0                              | Evidence unavailable                                     | Pilot start and above                                          |
| B-13 | Tenant isolation and platform admin live/browser acceptance absent            | P0/P1 depending on launch scope | Implemented but not accepted                             | Pilot start for tenant/customer access                         |
| B-14 | Credential-like paths reachable on open PR #131; rotation status unavailable  | P0                              | Currently verified open / evidence unavailable           | Pilot start and above                                          |
| B-15 | Terms document/legal acceptance gap recorded in current-main release blockers | P0                              | Historical finding requiring revalidation                | Customer onboarding                                            |

## Conditions for a controlled pilot to begin

A controlled pilot must not begin until the Project Owner separately authorizes it and the applicable gates below are satisfied. W7-02 metrics are **not** in this list because they are generated by the pilot itself.

1. W7-01 completes real onboarding preparation for the approved organizations, with consent, support log and campaign readiness evidence.
2. The pilot-specific W8-01 release gate is signed for the exact candidate SHA.
3. The exact candidate SHA has green CI and a successful deployment through the approved workflow. Current `main` CI is green, but no matching production deployment was found at the evidence cut-off.
4. Production email transport is configured and invitation/reset delivery is accepted if those flows are used.
5. Provider activation, callback security, approved tariff and controlled call acceptance are complete if voice campaigns are in scope.
6. Payment/top-up provider reconciliation and wallet crediting are accepted, or the pilot is explicitly designed with no paid operations and no customer billing.
7. Backup/restore and incident procedures are accepted with recorded RTO/RPO where customer data is in scope.
8. Required CI checks, PR approvals, RC branch protection, admin bypass restriction and self-review prevention are enforced.
9. PR #131 credential-like artifacts are removed or safely closed, and rotation/revocation status is documented by the responsible owner without exposing values.
10. Consent, opt-out, retention and data-protection controls are accepted for the pilot jurisdiction.
11. Applicable authoritative pilot requirements are supplied to the extent they govern pilot conduct; final W8-02 acceptance still requires §§33–36.

After the pilot runs, W7-02 produces the outcome evidence used to decide whether a commercial launch may be considered.

## Required approvals

| Approval                                     | Owner                                      |
| -------------------------------------------- | ------------------------------------------ |
| Final launch authorization for any stage     | Project Owner                              |
| W7-02 acceptance                             | Product/Data with Project Owner acceptance |
| W7-01 pilot authorization and acceptance     | Product/QA with Project Owner acceptance   |
| W8-01 release gate signature                 | Tech Lead                                  |
| Provider activation and live call            | Platform Owner / authorized operator       |
| Production tariff and payment reconciliation | Product/Finance/Tech                       |
| Infrastructure expenditure                   | Project Owner                              |
| Governance setting changes                   | Repository/Org owner                       |
| Credential rotation/revocation confirmation  | Security owner                             |

## Conditions for reassessment

Reassessment should occur when:

- W7-02 report and acceptance evidence are available for pilot-outcome and commercial reassessment.
- §§33–36 and §33 source text are available.
- A candidate SHA has both a green CI run and a successful matching deployment. Current `main` at `97bd879...` has green CI but no matching deployment evidence at this cut-off.
- Applicable P0 issues in `v1-backlog.md` are marked accepted with evidence, not merely implemented.
- Current GitHub governance and production environment findings are rechecked read-only.
- Public production health and deployment evidence are reconciled again at the reassessment timestamp.

Until then, this record remains advisory and W8-02 remains `In Progress`.

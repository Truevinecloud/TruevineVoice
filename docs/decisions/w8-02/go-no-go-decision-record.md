# W8-02 go/no-go decision record

## Status and authority

| Field               | Value                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Task                | W8-02 — Go/no-go + V1 backlog                                                                                                |
| Authorized status   | **In Progress**                                                                                                              |
| Record type         | Preliminary advisory decision record                                                                                         |
| Baseline            | Canonical `main` at `c282baab74e9d44c43922b828438a4978a4745a6`; active production `6a36014f381d83353f476f99942b071747afaffb` |
| Evidence cut-off    | 2026-11-30; live health probe at `2026-11-30T12:29:15.075Z`                                                                  |
| Dependency          | W7-02 unresolved (`Not Started`, no pilot metrics report)                                                                    |
| Specification       | §§34–36 authoritative text unavailable; framework below follows the approved assignment brief only                           |
| Final authorization | Project Owner only                                                                                                           |

This record does not authorize a launch. It does not mark W8-02 complete. It makes no claim of full §§34–36 compliance because authoritative specification text remains unavailable.

## Decision classifications used

| Classification                           | Meaning                                                                                                                                                               |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GO                                       | All mandatory launch gates are satisfied by sufficient acceptance evidence.                                                                                           |
| CONDITIONAL GO                           | A narrowly defined activity may proceed under documented restrictions; mandatory safety, financial, privacy and operational controls are satisfied for that activity. |
| NO-GO                                    | Mandatory launch requirements remain unresolved, evidence is insufficient, or unacceptable operational, security, financial or customer risks exist.                  |
| DECISION PENDING — insufficient evidence | Required evidence has not been produced; no launch classification can be responsibly issued yet. Current operational posture remains restricted.                      |

## Separation of evidence layers

| Layer                      | Current finding                                                                                                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engineering implementation | Substantial implementation exists across auth, RBAC, campaigns, audio, billing, telephony, observability, backup and deployment. Much of it is code/test evidence only.                        |
| Automated testing          | At `c282baa...`, production build, E2E tests, lint/typecheck/Prisma validation and audio-browser checks succeeded; `Unit tests` failed in CI run `46411053539`.                                |
| CI/CD deployment           | Latest successful production deployment is `6a36014f...`; latest deployment attempt for `c282baa...` failed at the CI-gate verification step.                                                  |
| Production availability    | Public `/health` returned `status=ok`, `environment=production`, `version=6a36014f...`, with PostgreSQL and Redis up. Production availability is not equivalent to accepted release readiness. |
| Manual acceptance          | No accepted W7-01 pilot campaign, W7-02 metrics report, W8-01 release gate signature, live call, production restore drill, or live alert-delivery acceptance found.                            |
| Pilot validation           | W7-01 documents real pilots as not onboarded; all pilot register statuses pending. W7-02 has no evidence.                                                                                      |
| Commercial readiness       | No approved production tariff, live top-up provider, reconciled customer spend, or cost-per-reached-contact evidence.                                                                          |

## Decision summary

| Readiness level                    | Classification                                                      | Decision rationale                                                                                                                                                                                                                                                                           | Mandatory conditions before reassessment                                                                                                                                                             | Residual risks if forced early                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Internal testing                | **CONDITIONAL GO**                                                  | Restricted engineering validation can use disposable environments and existing code/tests. This is not customer-facing and does not depend on unresolved launch gates. The failing `Unit tests` check at current `main` means `c282baa...` must not be treated as a clean release candidate. | No real customer data; no live provider or billable operation; no production deployment from a failing SHA; isolate fixtures; record defects; fix or report the failing unit-test gate.              | Unverified code paths may be mistaken for release readiness; disposable results may not predict production behaviour.                              |
| 2. Controlled pilot                | **DECISION PENDING — insufficient evidence; current posture NO-GO** | W7-02 is unaccepted and has no metrics. W7-01 has no real onboarded organizations or campaigns. Production email, provider activation, live call, approved tariff, live top-up reconciliation, backup restore and governance controls are not accepted.                                      | W7-01 real onboarding and campaigns; W7-02 accepted metrics report; W8-01 release gate; accepted safety, financial, privacy and operational controls; stable CI and deployment; owner authorization. | Customer harm, undelivered invitations/resets, unauthorised spend, inaccurate billing, failed recovery, unproven consent handling.                 |
| 3. Limited commercial launch       | **NO-GO**                                                           | Customer-facing commerce requires financial integrity, provider dispatch, tariff approval, payment reconciliation, support readiness and accepted operational controls. None is sufficiently evidenced.                                                                                      | Close all P0 launch blockers in `v1-backlog.md`; complete at least one accepted controlled pilot; accept W7-02 and W8-01; enforce governance; resolve credential-exposure concern.                   | Double debit or unpriced calls, unresolved refunds/reversals, provider credential exposure, lack of support recourse, regulatory/consent exposure. |
| 4. General production availability | **NO-GO**                                                           | Mandatory acceptance evidence is broadly absent; governance remains permissive; current `main` CI/deployment gate failed; authoritative specification sections are missing.                                                                                                                  | All mandatory gates verified and accepted; §§33–36 resolved and mapped; owner final authorization.                                                                                                   | Reputational, financial, security and operational failure at scale.                                                                                |

## Supporting evidence for the decision

### Current verified baseline

- GitHub repository API confirms `Truevinecloud/TruevineVoice`, public, default branch `main`.
- `git ls-remote` and GitHub commits API confirm `main` at `c282baab74e9d44c43922b828438a4978a4745a6`, commit date `2026-11-30T11:37:33Z`.
- Public `/health` returned `version=6a36014f381d83353f476f99942b071747afaffb` at `2026-11-30T12:29:15.075Z`.
- GitHub deployments API confirms deployment `8160655713` for `6a36014f...` succeeded at `2026-11-30T09:15:46Z`.
- GitHub deployments API confirms deployment `8164666476` for `c282baa...` failed at `2026-11-30T11:39:24Z`.
- GitHub check-runs API confirms `Unit tests` failed at `2026-11-30T11:57:03Z` for `c282baa...`.

### Dependency and pilot evidence

- Workplan W7-02 remains `Not Started`; acceptance is `Pilot report complete`; no report found.
- `docs/pilot/w7-01/pilot-acceptance-register.md` states PILOT-001 through PILOT-005 are planned slots, not onboarded organizations; all statuses pending.
- `docs/pilot/w7-01/pilot-readiness-assessment.md` states overall `NO-GO`, Section 33 missing, pilot organizations not identified, and owner authorization pending.
- No evidence was found for activation, time-to-value, top-up conversion, repeat use, spend, cost per reached contact or support burden. These are recorded as `Evidence unavailable — pending W7-02`.

### Safety, financial and operational evidence

- `docs/release-blockers.md` records no configured email provider; password reset and invitations do not work in production.
- `docs/runbooks/first-controlled-voice-call.md` is `prepared, NOT executed`; no live call acceptance.
- `docs/release/rc1-integration-matrix.md` records no provider credential, callback key, voice dispatch or live call activation in the RC evidence window.
- `apps/worker/src/reliability/dispatch-cost-policy.ts` fails closed when no approved tariff exists.
- `docs/payments/mtn-airtel-verified-contract-plan.md` is documentation only; no live payment activation, provider collection, callback, reconciliation or wallet-credit path is evidenced.
- `docs/w6-03-restore-drill.md` states no actual production backup restoration has been executed; W1-10 remains unaccepted.
- `docs/w6-04-resource-review.md` states W6-02 is not production-accepted and that all upgrade thresholds are proposals until owner-approved.
- `docs/governance/rc1-governance-recommendations.md` plus live GitHub API checks show required CI checks absent, zero required approvals, Admin `always` ruleset bypass, RC/release branches unprotected, production environment `can_admins_bypass=true`, `prevent_self_review=false`, secret scanning disabled, no CODEOWNERS, and open PR #131 with credential-like paths by filename only.

## Blocking issues

| ID   | Blocker                                                                          | Severity                        | Current classification                                |
| ---- | -------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------- |
| B-01 | W7-02 pilot metrics report missing and unaccepted                                | P0                              | Evidence unavailable                                  |
| B-02 | W7-01 real pilots and campaigns not evidenced                                    | P0                              | Implemented but not accepted / evidence unavailable   |
| B-03 | Authoritative §§33–36 unavailable                                                | P0                              | Evidence unavailable                                  |
| B-04 | Current `main` unit tests failing and deployment attempt for `c282baa...` failed | P0                              | Currently verified open                               |
| B-05 | Governance controls permissive                                                   | P0                              | Currently verified open                               |
| B-06 | Production email transport unconfigured                                          | P0                              | Currently verified open in current-main documentation |
| B-07 | Africa’s Talking production activation and live-call acceptance absent           | P0                              | Implemented but not accepted / evidence unavailable   |
| B-08 | Approved production tariff absent; dispatch cost policy fails closed             | P0                              | Currently verified open                               |
| B-09 | Live MTN/Airtel top-up collection and reconciliation absent                      | P0                              | Implemented but not accepted / evidence unavailable   |
| B-10 | Production backup activation and restore drill not accepted                      | P0                              | Implemented but not accepted                          |
| B-11 | W6-02 production acceptance and live alert delivery absent                       | P0                              | Currently verified open                               |
| B-12 | W8-01 release gate not signed                                                    | P0                              | Evidence unavailable                                  |
| B-13 | Tenant isolation and platform admin live/browser acceptance absent               | P0/P1 depending on launch scope | Implemented but not accepted                          |
| B-14 | Credential-like paths reachable on open PR #131; rotation status unavailable     | P0                              | Currently verified open / evidence unavailable        |
| B-15 | Terms document/legal acceptance gap recorded in current-main release blockers    | P0                              | Historical finding requiring revalidation             |

## Mandatory conditions for any future controlled pilot

A controlled pilot must not proceed until all of the following are satisfied and accepted:

1. Authoritative §33 and §§34–36 text is supplied and mapped to evidence.
2. W7-01 completes real onboarding of the approved number of organizations with consent, support log and real campaign evidence.
3. W7-02 produces and the Project Owner accepts the pilot metrics report.
4. W8-01 release gate is signed.
5. `main` CI is green, including the currently failing unit-test gate, and the exact release SHA deploys successfully through the approved workflow.
6. Production email transport is configured and invitation/reset delivery is accepted.
7. Provider activation, callback security, approved tariff and controlled call acceptance are complete.
8. Payment/top-up provider reconciliation and wallet crediting are accepted, or the pilot is explicitly designed with no paid operations and no customer billing.
9. Backup/restore and incident procedures are accepted with recorded RTO/RPO.
10. Required CI checks, PR approvals, RC branch protection, admin bypass restriction and self-review prevention are enforced.
11. PR #131 credential-like artifacts are removed or safely closed, and rotation/revocation status is documented by the responsible owner without exposing values.
12. Consent, opt-out, retention and data-protection controls are accepted for the pilot jurisdiction.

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

- W7-02 report and acceptance evidence are available.
- §§33–36 and §33 source text are available.
- The current `main` SHA has a green CI run and a successful matching deployment, or a newer accepted SHA is established.
- P0 blockers in `v1-backlog.md` are marked accepted with evidence, not merely implemented.
- Current GitHub governance and production environment findings are rechecked read-only.
- Public production health and deployment evidence are reconciled again at the reassessment timestamp.

Until then, this record remains advisory and W8-02 remains `In Progress`.

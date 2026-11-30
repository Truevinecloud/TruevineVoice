# W8-02 decision package — go/no-go and V1 backlog

## Status and authority

| Field                    | Value                                            |
| ------------------------ | ------------------------------------------------ |
| Task                     | W8-02 — Go/no-go + V1 backlog                    |
| Week                     | 8                                                |
| Category                 | Decision                                         |
| Responsibility           | Product/Tech                                     |
| Priority                 | P0                                               |
| Authorized status        | **In Progress**                                  |
| Dependency               | W7-02 — unresolved                               |
| Environment              | Docs                                             |
| Acceptance               | Decision record + V1 backlog                     |
| Specification references | §§34–36; related W7-02 evidence reference is §33 |
| Final acceptance         | Not authorized; remains with the Project Owner   |
| Launch authorization     | Not authorized by this package; advisory only    |

This package is a **preliminary** W8-02 decision package. W7-02 remains `Not Started` and unaccepted. No unconditional GO recommendation is made. W8-02 must remain `In Progress` until the Project Owner reviews and accepts the deliverables.

No official workplan CSV, specification, ADR, code, CI workflow, production configuration, infrastructure, or shared existing document was modified by this work.

## Baseline used for this package

Evidence cut-off: **2026-11-30**. The public production health probe was read at `2026-11-30T12:29:15.075Z`.

| Item                                  | Verified value                                                                         | Evidence                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Canonical repository                  | `Truevinecloud/TruevineVoice`                                                          | `gh repo view Truevinecloud/TruevineVoice --json ...`                                     |
| Repository visibility                 | Public, not archived                                                                   | GitHub repository API                                                                     |
| Default branch                        | `main`                                                                                 | GitHub repository API                                                                     |
| Latest verified remote `main` SHA     | `c282baab74e9d44c43922b828438a4978a4745a6`                                             | `git ls-remote ... refs/heads/main`; GitHub commits API                                   |
| Commit date                           | `2026-11-30T11:37:33Z`                                                                 | GitHub commits API                                                                        |
| Commit subject                        | `fix(w6-02): complete observability acceptance corrections (#163)`                     | GitHub commits API                                                                        |
| Active production release             | `6a36014f381d83353f476f99942b071747afaffb`                                             | Public `https://voice.truevinecloud.online/health`, `status=ok`, `environment=production` |
| Last successful production deployment | Deployment `8160655713`, SHA `6a36014f...`, success `2026-11-30T09:15:46Z`             | GitHub deployments and statuses API                                                       |
| Latest deployment attempt for `main`  | Deployment `8164666476`, SHA `c282baa...`, failure `2026-11-30T11:39:24Z`              | GitHub deployments and statuses API                                                       |
| Latest CI run for `c282baa...`        | Run `46411053539`, conclusion `failure`; `Unit tests` failed at `2026-11-30T11:57:03Z` | GitHub check-runs API                                                                     |
| Documentation worktree                | `C:\Users\2ndstreet\TruevineVoice-w8-02-docs`                                          | `git worktree list`                                                                       |
| Documentation branch                  | `docs/w8-02-go-no-go-v1-backlog`                                                       | `git status --short --branch`                                                             |
| Worktree base                         | `c282baab74e9d44c43922b828438a4978a4745a6`                                             | `git worktree add -b ...`                                                                 |

The initial assessment was performed on `release/pr42-migration-approval` at `6a1d69dfb6429d2805638f2d351bff44b4f53853`. That commit is now treated as a **historical baseline**, not the sole launch-readiness baseline.

The reported active development directory `F:\TruevineVoice` was not available in this environment: `Test-Path 'F:\'` returned `False` and only the `C:` filesystem drive was mounted. This is recorded as an evidence limitation; no inference was made from that path.

## Workplan rows used

Source: `C:\Users\2ndstreet\Downloads\Truevine_Voice_MVP_Workplan_v4.csv`; also present in Git history at commit `5ea1873` as `Truevine_Voice_MVP_Workplan_v4.csv`.

| ID    | Exact workplan status                                                                                                   | Acceptance / evidence                     | Spec ref    |
| ----- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ----------- |
| W6-04 | `Not Started` in workplan; current-main document says `In Progress — production evidence collected, acceptance pending` | `Baseline + upgrade threshold documented` | Cost policy |
| W7-01 | `Not Started`; current-main pilot documents say `In Progress`, preparation only                                         | `Pilots complete real campaigns`          | §33         |
| W7-02 | `Not Started`                                                                                                           | `Pilot report complete`                   | §33         |
| W8-01 | `Not Started`                                                                                                           | `Release gate signed`                     | §37         |
| W8-02 | `Not Started`; this package records authorized status `In Progress` only                                                | `Decision record + V1 backlog`            | §34–36      |

Official statuses are quoted from the workplan. Documentation statuses are reported separately and do not replace formal acceptance.

## Specification coverage register

Authoritative specification §§33–36 were not found in the repository, GitHub PRs/issues, or local project document locations. The following register is maintained so that inferred workplan scope is never presented as authoritative specification text.

| Spec | Topic inferred from workplan/assignment | Current coverage in this package                                                                                         | Authoritative status                                                              |
| ---- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| §33  | Pilot validation and MVP metrics        | W7-02 dependency status, W7-01 pilot evidence and missing metric register recorded in `mvp-readiness-evidence-matrix.md` | **Awaiting authoritative text; no compliance claim**                              |
| §34  | Go/no-go decision criteria              | Four-stage advisory framework recorded in `go-no-go-decision-record.md`                                                  | **Awaiting authoritative text; framework follows approved assignment brief only** |
| §35  | V1 backlog prioritization               | Evidence-derived backlog recorded in `v1-backlog.md`                                                                     | **Awaiting authoritative text; no compliance claim**                              |
| §36  | Infrastructure evolution                | Staging, managed PostgreSQL and object storage assessment recorded in `infrastructure-evolution-assessment.md`           | **Awaiting authoritative text; proposed triggers are recommendations only**       |

Full W8-02 acceptance remains dependent on resolving this documentation gap.

## Document index

| File                                     | Purpose                                                                                                                            |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`                              | Baseline, status, evidence source register, historical/current reconciliation, specification coverage register                     |
| `go-no-go-decision-record.md`            | Advisory decisions for internal testing, controlled pilot, limited commercial launch, and general production availability          |
| `mvp-readiness-evidence-matrix.md`       | Evidence classification, revalidated blockers, readiness matrix, pilot evidence and missing evidence register                      |
| `v1-backlog.md`                          | Evidence-derived backlog separated into MVP acceptance, MVP corrective work, V1 product, V1 infrastructure and future enhancements |
| `infrastructure-evolution-assessment.md` | Current architecture, observed evidence, proposed measurable triggers, risks, cost considerations, migration and rollback          |

## Evidence source register

Read-only sources reviewed include:

- GitHub repository, commit, PR, ruleset, environment, deployment, status and check-run APIs for `Truevinecloud/TruevineVoice`.
- Public production `/health` response at `https://voice.truevinecloud.online/health`.
- Current-main documentation at `c282baa...`, including:
  - `docs/pilot/w7-01/README.md`
  - `docs/pilot/w7-01/pilot-readiness-assessment.md`
  - `docs/pilot/w7-01/pilot-acceptance-register.md`
  - `docs/pilot/w7-01/pilot-monitoring-checklist.md`
  - `docs/w6-03-restore-drill.md`
  - `docs/w6-04-resource-review.md`
  - `docs/release/rc1-integration-matrix.md`
  - `docs/governance/rc1-governance-recommendations.md`
  - `docs/release-blockers.md`
  - `docs/runbooks/production-deployment.md`
  - `docs/runbooks/production-backup-activation.md`
  - `docs/runbooks/first-controlled-voice-call.md`
  - `docs/payments/mtn-airtel-verified-contract-plan.md`
  - `docs/rbac-012-tenant-isolation.md`
  - `docs/rbac-013-sensitive-action-audit.md`
  - `infrastructure/minio/README.md`
  - relevant ADRs and runbooks.
- Current-main implementation and test paths for telephony, billing, payments, campaigns, audio, auth, RBAC, observability, backup and deployment.
- Official workplan CSV at the local path stated above.

## Historical versus current findings

| Earlier finding                                                        | Current revalidation result                                                                                                                                           |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial assessment used `release/pr42-migration-approval` at `6a1d69d` | Superseded for this package by canonical `main` at `c282baa`                                                                                                          |
| W6-04 documents active production SHA `51126236...`                    | Historical: GitHub shows deployment `8156354984` was later `inactive`; live health now reports `6a36014f...`                                                          |
| W6-03 documents baseline `d8520a9...`                                  | Historical: deployment `8149320399` was later `inactive`; live health now reports `6a36014f...`                                                                       |
| RC1 matrix records deployed baseline `8fcb552...`                      | Historical and scoped to the RC1 evidence window; later deployments supersede it                                                                                      |
| W7-01 readiness assessment says W6-02 was staged only on `15928c6`     | Partially superseded: PR #163 merged W6-02 changes into `main` at `c282baa`, but W6-02 is still not production-accepted and no live alert delivery evidence was found |
| PR #42 migration authorization                                         | Historical and scoped to that release; it does not authorize current deployment                                                                                       |
| Credential-like paths on PR #131                                       | Still reachable on open PR #131 by filename only; absent from current merged `main` tree; rotation status unavailable                                                 |

## Relevant unmerged work

Open PRs observed:

|  PR | Title / relevance                                                                                                       | State            |
| --: | ----------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 164 | `fix(admin): restore operations metrics proxy and authentication state handling`; duplicate title of merged #165        | Open, no reviews |
| 131 | `Release: TruevineVoice MVP Production (W1-11 through W6-04)`; provider activation and credential-like artifact concern | Open, no reviews |
| 129 | `Release: TruevineVoice MVP Production`                                                                                 | Open, no reviews |
| 126 | `Update README.md`                                                                                                      | Open             |
| 102 | `Feat/platform admin UI search 2`                                                                                       | Open             |
| 101 | `fix: restore GET /platform/admin/roles route`                                                                          | Open             |
|  99 | `feat: improve platform admin UI/UX and add user search`                                                                | Open             |
|  98 | `feat: improve platform admin UI/UX and add user search`                                                                | Open             |

No open PR was found for W7-02, W8-01, W8-02, staging, object storage or a dedicated governance correction. Relevant branches without matching open PRs must not be treated as merged, deployed or accepted functionality.

## Decision summary

See `go-no-go-decision-record.md`. In brief:

| Readiness level                 | Classification                                                              |
| ------------------------------- | --------------------------------------------------------------------------- |
| Internal testing                | CONDITIONAL GO, restricted to non-customer, disposable/engineering activity |
| Controlled pilot                | DECISION PENDING — insufficient evidence; current posture is NO-GO          |
| Limited commercial launch       | NO-GO                                                                       |
| General production availability | NO-GO                                                                       |

No classification in this package overrides Project Owner authorization.

## Validation and handoff

Validation results, Git diff summary and commit SHA are recorded in the final handoff report delivered with this package. The package intentionally keeps W8-02 `In Progress`.

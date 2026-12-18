# BILL-004 engineering closure and task handover

Date: 2026-12-18

## Current status

**BILL-004: In Progress — Engineering Complete, Production Acceptance
Blocked.**

The BILL-004 implementation and engineering verification are accepted based on
the reported hosted CI, browser, database-integration and settlement-integrity
evidence. This record does not authorize production activity.

Preserved release and review references:

- PR [#345](https://github.com/Truevinecloud/TruevineVoice/pull/345)
- Merge commit `44f745dc50c988a1397375200f92a1be703f93ef`
- Verified main SHA `ea87744578bb2524131cf32d0e9ec8b8d28f5548`
- Current-main CI
  [50331718846](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50331718846)
- Billing-browser screenshots
  [artifact 17225904503](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50298772694/artifacts/17225904503)
- Current-main billing artifact
  [artifact 17242576868](https://github.com/Truevinecloud/TruevineVoice/actions/runs/50331718846/artifacts/17242576868)

The accepted engineering boundary includes integer-minor-unit pricing,
immutable execution pricing snapshots, callback occurrence timestamps,
durable replay/conflict evidence, transactional settlement, concurrent
exactly-once settlement and duplicate-charge prevention. The billing-browser
workflow uses a disposable fixture API; the hosted Linux E2E evidence covers
the real NestJS/PostgreSQL/Redis integration.

The additive migration
`20261217120000_voice_usage_fixed_charge_snapshot` remains listed in
`infrastructure/migrations-reviewed.json`. The manifest is a review allow-list;
it is not migration approval.

## Remaining external gates

All of the following remain required:

1. Independent retrospective review of PR #345. The PR currently has no
   recorded independent review; the posted review packet does not replace a
   GitHub review decision.
2. Explicit production migration approval for the BILL-004 migration.
3. W1-10 encrypted off-site backup and recovery acceptance, including the
   applicable W6-03 evidence.
4. Explicit production authorization.
5. Protected production-environment approval.
6. Approved tariff and provider readiness.
7. Explicit authorization for any live call and wallet operation.
8. Production deployment and manual acceptance.

No provider call, tariff publication, production migration, wallet mutation or
production deployment was performed by this handover.

## Exact resumption instructions

When the owner resumes deployment work:

1. Re-fetch `main` and identify the exact eligible SHA at that time. Do not
   reuse `ea87744578bb2524131cf32d0e9ec8b8d28f5548` without revalidation because
   `main` may have advanced.
2. Confirm that the revalidated SHA has the applicable hosted CI and browser
   checks, and record the exact run URLs and result.
3. Inspect `infrastructure/migrations-reviewed.json` at that same SHA and
   confirm the applicable migration set. Obtain explicit written approval for
   production migration; do not treat the manifest as approval.
4. Record the independent retrospective review, W1-10/W6-03 recovery
   acceptance, approved tariff/provider readiness and the exact live-call or
   wallet scope before enabling any paid operation.
5. Confirm protected-environment reviewers and required deployment gates are
   active for the exact SHA.
6. Only after every gate is recorded may an authorized owner manually dispatch
   `.github/workflows/deploy.yml` with the revalidated SHA and
   `authorize_production=true`.
7. Perform the documented post-deployment health, migration, billing and manual
   acceptance checks. Stop and report if any gate is absent; do not bypass it.

## Next independent P0 recommendation

### W1-02 — Create/confirm monorepo

| Field | Recommendation |
| --- | --- |
| Workplan source | Historical authoritative snapshot `5fef2a3:Truevine_Voice_MVP_Workplan_v4.csv` |
| Week / epic | Week 1 / Repository |
| Owner lane | Backend/DevOps |
| Priority | P0 |
| Workplan status | In Progress |
| Dependency | W1-01 — Freeze MVP boundaries (`Done`) |
| Acceptance | Fresh clone runs locally |
| Environment | Local |

**Implementation status:** The repository already contains the npm workspace
monorepo, the `apps/*` and `packages/*` workspaces, local dependency scripts and
the exact-SHA build/CI foundation. The remaining workplan gap is acceptance
evidence for a fresh clone and local startup; this recommendation is therefore
for independent verification and closure, not speculative architecture work.

**Reason for selection:** W1-02 is the earliest unresolved independent P0,
has no unmet workplan dependency, is not tied to BILL-004 production
acceptance or W1-10 infrastructure, and is a prerequisite for later repository
and frontend work. The current branch/worktree inventory showed assignments for
other candidate P0 lanes, including W1-10, W1-11, W2-03, W3-03/W3-04, W4-01,
W6-02, W6-03, W6-05 and W7-03; those were excluded rather than duplicated.

**Assignment boundary:** Do not begin W1-02 implementation or verification
until the owner explicitly confirms this assignment.

## Files and verification

Files changed by this handover:

- `docs/bill-004-voice-usage-pricing.md`
- `docs/bill-004-engineering-closure-handover-2026-12-18.md`

Commands run for this documentation-only handover:

1. Read `README.md`, `AGENTS.md`, the BILL-004 record, ADR index and existing
   workplan/acceptance records.
2. Inspected the authoritative workplan snapshot
   `5fef2a3:Truevine_Voice_MVP_Workplan_v4.csv`.
3. Inspected active branches, worktrees and candidate assignment lanes.
4. No implementation, provider call, wallet mutation, migration, deployment or
   production data change was run.

No code, test, lint, typecheck or build behavior was changed. No new
verification command was required beyond documentation inspection and the
final diff review.

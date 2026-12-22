# Migration governance remediation

Status: **production hold remains active**.

## Incident

PR #358 (`chore(migrations): approve campaign activation idempotency`) was
merged by `benjatruevine` at
`4d329d7af54a796f4ae1c0500d5010bdcca4bbb4` with zero recorded reviews. The
exact migration SQL still has SHA-256
`812C2D406970BE66949464F61A1FE9C509D85B4DF4BBA97B543B12ABF7705CED`.
That merge is not retrospective independent approval and does not authorize
production migration execution.

At the time of PR #358, the repository ruleset `AuthorisedCI/CD` permitted pull
requests with zero approving reviews, and `main` was not branch-protected
through the legacy branch-protection endpoint. The ruleset has now been
updated to require at least one approving review, dismiss stale approvals,
require approval after the last push and resolve review threads. The existing
administrator bypass remains visible and must not be used for this remediation.

The `Independent migration review` status check is deliberately not yet a
required ruleset check: GitHub evaluates a `pull_request_target` workflow from
the default branch, and this workflow exists only on PR #361 until that PR is
merged. Making the check required before it lands would deadlock the initial
retrospective-remediation PR. Add the status check to the `main` ruleset
immediately after this workflow is merged, before accepting any subsequent
migration-governance PR.

## Guard analysis

`infrastructure/scripts/deploy.mjs` previously checked only that migration
directory names and `infrastructure/migrations-reviewed.json` entries matched.
It did not inspect reviewer identity, GitHub review state, exact SQL checksums or
approval provenance. The manifest currently has directory parity, so no
unlisted migration name is discoverable from the checkout alone. The same
provenance weakness applies to every allow-listed migration unless its
independent review is recorded separately.

The live migration ledger was not inspected because that requires an authorized
read-only production session. Therefore the set of migrations pending on the
live database is not asserted here.

## Remediation

1. `migration-review.yml` runs from trusted default-branch code and requires an
   `APPROVED` review by someone other than the PR author on the exact head SHA
   for every migration-governance PR.
2. `independent-migration-reviews.json` marks the campaign activation migration
   as requiring a record but intentionally contains no approval record.
3. The protected deployment workflow validates each required record against the
   current migration SQL SHA-256 and GitHub's live review identity, review ID,
   pull request, head commit, review-body checksum and approval timestamp before
   any SSH connection to production.
4. A genuine reviewer must complete the exact SQL review package, record the
   immutable GitHub review reference and add the record in a separately reviewed
   PR. No record may be fabricated or copied from PR #358.

For a small team, the sustainable mechanism is a two-person rule: one person
authors the migration and allow-list change; a different person reviews the
exact SQL and checksum; the trusted `pull_request_target` check and protected
ruleset enforce that relationship; deployment revalidates the immutable record
against GitHub immediately before release activation.

## Review record format

The reviewer must submit an `APPROVED` review on the exact current PR head. The
review body must include each checklist phrase below and the exact uppercase
SHA-256 printed by the gate:

- `SQL semantics`
- `Prisma parity`
- `organization-scoped uniqueness`
- `expand/contract compatibility`
- `lock impact`
- `failure handling`
- `backup/recovery`
- `rollback limitations`

After that approval, do **not** push the durable record to the approval PR:
doing so changes its head and makes the exact-head approval stale. Create a
separate record-only PR that changes only
`infrastructure/independent-migration-reviews.json`. Add the record's own PR
number as `recordPr` and the already-approved migration PR as `reviewPr`.
The trusted migration workflow validates the source PR's exact-head approval,
SQL checksum, reviewer identity, review ID, timestamp and review-body checksum;
the ordinary protected ruleset independently reviews the record-only PR. The
deployment validator also requires the record PR to be merged and verifies that
the durable record is present at that PR's merge commit. This two-PR sequence
preserves the source approval and avoids requiring a review record that can only
be created after the review it is meant to describe.

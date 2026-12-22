# ADR 0043: Independent migration review provenance

## Status

Accepted for governance remediation; production approval remains withheld.

## Context

The migration deployment guard checked only directory-name parity against
`infrastructure/migrations-reviewed.json`. GitHub allowed PR #358 to merge with
zero approving reviews, so manifest membership did not prove independent
review, exact SQL review or approval provenance.

## Decision

Migration-governance changes require an approval from someone other than the PR
author on the exact pull-request head. A trusted `pull_request_target` workflow
performs this check using the GitHub review API and must be a required ruleset
status check.

The protected deployment workflow additionally validates a repository review
record for each migration explicitly marked as requiring independent review.
The record must contain the exact SQL SHA-256, review pull request, review ID,
reviewer, reviewed head commit, review-body SHA-256 and approval timestamp. The
workflow recomputes the SQL and review-body hashes and checks the live GitHub
review before any production SSH connection; it fails closed when the record is
missing or inconsistent.

This is a two-person rule, not a self-attestation mechanism. A migration author
cannot approve their own migration. A separate retrospective review PR is
required for a migration merged before this control existed.

## Consequences

- Review provenance survives outside the transient PR UI and is checked again
  at deployment time.
- A missing record blocks deployment rather than silently treating an
  allow-list entry as approval.
- The repository must configure one required approving review, last-push review,
  resolved review threads and the trusted status check in the `main` ruleset.
- Existing migrations without a recorded requirement are not retroactively
  reclassified by this change; the release owner must explicitly add any
  migration requiring retrospective review. No historical approval is
  fabricated.

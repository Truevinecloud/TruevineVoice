# W8-01 Release Tag Proposal

## Current state

- No Git tag points at `b29bfbcf94484d8498feb1f0e258f830a6446df5`.
- `git describe --tags --always --dirty` returns `b29bfbc`.
- Deployment is controlled by exact 40-character SHA in `.github/workflows/deploy.yml`.

## Proposed convention

- Tag format: `v0.1.0-rc.<n>` or `release-<short-date>-<short-sha>`.
- The tag must point only to a commit that has green CI and an explicit approval.
- Deployment must continue to verify the full 40-character SHA, not only the tag name.

## Decision required

The repository owner must decide whether the full commit SHA is sufficient release identification. If an immutable tag is required, create it only after the release gate is signed. Do not tag an unverified or superseded commit.

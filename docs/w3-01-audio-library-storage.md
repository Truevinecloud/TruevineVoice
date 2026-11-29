# W3-01 Audio Library and Storage — implementation evidence

## Scope

This change completes the audio-library correctness and security contract on top
of the already deployed foundation. It does not reopen the general audit, change
the pricing foundation, change the contacts deployment, activate live billing, or
enable external provider traffic.

## Implemented contract

- Uploads are validated by declared MIME plus byte signature, size, and parsed
  container duration before any durable write. Client-supplied duration and
  organization fields are never trusted.
- Tenant identity comes only from the session and URL. Every metadata, blob,
  playback, and quota operation rechecks membership and the `audio:create` or
  `audio:read` permission inside the database transaction.
- PostgreSQL BYTEA is the private default backend. S3 remains an opt-in adapter;
  reads and deletes route by the asset's persisted `storageBackend`.
- Asset metadata, append-only usage, and PostgreSQL bytes commit in one
  transaction. A quota or authorization refusal rolls back the whole operation,
  so an asset cannot be visible without bytes.
- For S3, the object is written first and removed if metadata cannot commit.
- Playback bytes are served only through the authenticated API route with
  `Cache-Control: private, no-store`; a failed usage/audit write now fails closed
  instead of being swallowed.
- Quota refusals use the stable `audio_quota_exceeded` code and HTTP 413. The
  per-file default is aligned to the documented 10 MiB limit.

## Verification

Hosted GitHub Actions gates are the authoritative verification for this change:
quality (Prisma validation, lint, typecheck), unit tests, end-to-end tests with
disposable PostgreSQL/Redis, security remediation tests with owned disposable
databases, and the production build.

Results, PR number, merge SHA and deployment evidence are recorded in the final
task report and the PR conversation. No local application services or local test
databases were used.

## Deferred

Live authenticated QA with real audio files, S3 credentials, and Polly traffic
remains pending explicit owner approval. Monthly TTS spend caps and provider
budget decisions remain out of scope for this correctness/security change.

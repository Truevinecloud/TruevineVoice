# ADR 0031 — Production backup storage and recovery custody

The production PostgreSQL logical backup runs on the Ubuntu host independently
of the application release symlink. An operator installs the reviewed backup
artifact into a root-owned, SHA-addressed directory and switches a separate
root-owned symlink. An application release or rollback cannot change this
artifact. Production PostgreSQL and Redis run natively and PM2 runs the apps.

Production receives only an age public recipient. Keep decryption identities
and original application encryption keys in separate off-host custody. The
backup commits a recovery point by publishing its encrypted manifest after the
encrypted dump and configuration and their readback checks. The manifest binds
the timestamp and checksums. The recovery host authenticates and verifies all
three objects.

Cloudflare R2 is the proposed primary storage. Its regular write token includes
object deletion. Keep the parent token on an independently administered signer.
An SSH forced command issues short-lived, exact-key PutObject/GetObject
credentials for a recent run. A two-day bucket lock covers the credential
issuance and validity window and protects against overwriting within that window.
The recovery principal uses a separate read/list token. A separate off-host,
bucket-scoped retention operator alone can expire complete recovery points.

Use the union of the newest point in each of 14 distinct UTC days, 4 distinct
ISO weeks and 3 distinct UTC months. Overlapping tiers share a point. A
calendar-aware inventory and deletion procedure applies this policy. Leave
object-age expiry disabled for completed backup prefixes. Inspect incomplete
uploads separately. The extra age guard on deletion gives bucket locks time to
expire. If a current period contains no backup, the newest available period
stands in for it. Section 31 reconciliation remains pending.

Cloudflare references

- [Temporary credentials and action scopes](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/)
- [Bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)
- [Lifecycle rules](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)

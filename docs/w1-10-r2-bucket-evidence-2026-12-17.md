# W1-10 R2 bucket evidence

Status: **Owner-reported configuration evidence; activation remains blocked.**

## Evidence

On 17 December 2026, the project owner inspected the production Cloudflare
account's R2 bucket settings and reported:

| Property | Observed value |
| --- | --- |
| Bucket | `truevinevoice-prod-backups` |
| Location hint | Western Europe (`WEUR`) |
| Location selection | Automatic/default; not an EU-restricted bucket |
| S3 endpoint | `https://12c61e809c4756b387f2639f0e84fbcf.r2.cloudflarestorage.com` |
| Storage class | Standard |
| Public development URL | Disabled |
| Custom domain | None |
| Bucket creation date | 17 December 2026 |
| PostgreSQL lock | Owner reports correction to `172800` seconds in progress |
| `prod/config/` lock | Owner reports addition in progress |

No token, secret, private key or credential was provided or recorded.

## Disposition

The bucket satisfies the owner-reported private-access, Standard-storage,
automatic/default-placement and endpoint checks, subject to independent
activation-time readback. Cloudflare describes `WEUR` as a best-effort
location hint, not a residency guarantee. It is not evidence of an EU
jurisdictional restriction; no such requirement was recovered from Section 31.
Any separate legal or owner residency decision remains outside the recovered
engineering requirement and must be recorded independently.

The lock changes are not yet independently verified. Until readback confirms
both prefixes with `maxAgeSeconds: 172800`, the reviewed lock policy is
unaccepted for activation.

Do not replace or delete that rule without an explicit storage-policy decision:
Cloudflare applies the strictest overlapping retention rule, and a whole-lock
configuration replacement can remove omitted rules. An additive `prod/config/`
rule may be considered separately, but it is also an external configuration
change requiring owner approval.

The signer, PostgreSQL, recovery-host, custody, alert-routing and first-backup
evidence remain outstanding. The signer must use the exact approved endpoint:
the standard endpoint for a location-hint bucket, or the `.eu` jurisdiction
endpoint only if an EU jurisdictional restriction is independently confirmed.
The existing systemd freshness monitor and external alert contract remain the
monitoring path; no R2 event-notification or Workers Paid configuration is
required.

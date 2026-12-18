# W1-10 §31 recovery requirements

Status: **Recovered workplan requirements; signed product-spec text remains
unavailable.**

## Provenance

The authoritative MVP workplan file
`Truevine_Voice_MVP_Workplan_v4.csv` was recovered from orphaned commit
`dd01536165995d40ef9bb42b2d52042bef9705dc` (30 November 2026). The file is
not present on the current release branches. The recovered rows reference
§31 and provide the operational acceptance requirements below.

This is not a substitute for the signed MVP v5.1 specification. It does not
define numeric RTO or RPO values; none were found in reachable or orphaned
project history.

## Recovered §31-linked requirements

| Workplan row | Requirement                                                                                                                                                                      | Acceptance evidence                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| W1-04        | Harden the VPS with a non-root deploy user, SSH keys only, disabled password/root SSH, firewall on 22/80/443, fail2ban or equivalent, and automatic security updates             | Security checklist captured in the live environment |
| W1-07        | Use immutable `/releases/<commit>` directories, a `/current` symlink, shared environment/storage, and retain the prior release for application rollback; migrations are separate | Rollback to the previous release tested             |
| W1-10        | Use a nightly encrypted database dump plus critical configuration/object metadata to an off-server destination; define retention; a snapshot is secondary, not the sole backup   | Automated backup and documented restore command     |
| W6-01        | Re-check state before external work and provide an emergency stop                                                                                                                | No new paid work after stop                         |
| W6-03        | Restore the database into an isolated environment and validate wallet/campaign integrity                                                                                         | Restore evidence and measured recovery time         |

## Operational interpretation

The approved implementation therefore must prove:

1. The backup is encrypted before leaving the production host.
2. The database and critical non-secret configuration metadata are stored
   off-server.
3. Retention is defined and applied by the separate retention operator.
4. Recovery is performed only in an isolated environment.
5. Wallet, ledger, campaign, organization and tenant integrity is checked
   after restoration.
6. Backup and recovery durations are measured.

Numeric RTO/RPO targets and any additional §31 obligations require the signed
specification owner to supply them before acceptance. No target is inferred
from the workplan or from the historical restore timing.

## Storage-jurisdiction verification

The recovered W1-10 row requires an off-server destination but does not name a
country, region, data-residency boundary or storage-provider jurisdiction. A
search of the recovered workplan commit and reachable Section 31-linked
material found no additional storage-jurisdiction requirement.

Cloudflare distinguishes a `weur` **location hint** from an `eu`
**jurisdictional restriction**. The owner-reported `WEUR` bucket setting
therefore records the selected Western Europe placement hint; it must not be
represented as proof of an EU jurisdictional restriction. If the signed
specification later requires EU residency, the bucket's immutable jurisdiction
must be independently confirmed and the signer must use the corresponding
`<account-id>.eu.r2.cloudflarestorage.com` endpoint. Until then, use the exact
endpoint shown by the approved bucket configuration and retain this
distinction in the activation evidence.

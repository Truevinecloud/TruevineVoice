# W6-03 Backup Restore Drill

**Status:** In Progress. Production Approval 2 backup and Approval 3 isolated-restore drill completed 2026-12-08 (evidence below); W6-03 acceptance remains pending W1-10 encrypted off-site backup evidence, a dedicated recovery environment, authoritative Section 31/RTO/RPO requirements, and populated-data recovery evidence.

## Historical evidence and current production baseline

- Earlier `origin/main` at discovery: `15928c66eea1001b80beab2763732d2d7c52226a`.
- Earlier public production health response: `status=ok`, `version=82a98d70d4edfea8a2673878f490266d9fc34eff`.
- Restore integration run `46244351774` passed at `63c389d4aaff1cf406f55b4aae0ae61a72bda6af`. That commit is historical evidence, not current-run evidence.
- The 2026-11-30 pre-integration public baseline returned portal HTTP 200 and API `status=ok`, `version=d8520a9ac73333b6726f1f179c086db422c19dfd`. PostgreSQL 18.7 is the owner-confirmed production version. Record the native server-reported version during activation.
- The encrypted backup tool verifies the backup-time ciphertext and plaintext SHA-256 manifest entries, decrypts into private staging, and defaults to verify-only. Its explicit restore path creates a uniquely named container and volume with `--network none`, then removes only resources whose identity it captured.

## W1-10 dependency and publication scope

The [production activation runbook](runbooks/production-backup-activation.md) requires a private object store with independent credentials and retention management, a public age recipient on production, a mode-600 identity on the approved recovery host, successful manual backup and strict verify-only checks, and monitored timers. Off-site activation remains pending. Public health does not establish any of these host-side facts.

W1-10 therefore remains unaccepted. The following owner actions are required before selecting a production backup for W6-03: confirm the approved off-site store and retention policy; confirm authorized key custody; provision and configure off-site storage and least-privilege access; install and enable the scheduled backup and freshness monitor; and provide a successful backup inventory/status record with timestamp, size and checksum. Do not place any credentials in GitHub or this report.

The earlier review note in `docs/postgresql-restore-verification-review.md` limited publication to an isolated test branch and excluded the workplan manifest. This current owner assignment authorizes a scoped W6-03 PR and deployment, but does not authorize publishing the excluded manifest or unrelated/credential-bearing PR #131 contents. The W6-03 files are recovered selectively; no credentials are copied.

The tracked repository does not contain the signed MVP v5.1 Section 31 text. The local historical drill record explicitly marked it unavailable. No RTO/RPO target or retention requirement is inferred here. Supply the authoritative Section 31 text and signed workplan when acceptance is reviewed; keep the task In Progress until then.

## Integrity checks implemented

`infrastructure/scripts/restore-integrity.sql` is shared by the isolated verifier and encrypted restore path. It reports aggregate row counts and opaque digests for the ledger projection and migration history without printing tenant identifiers, balances, or migration names. It fails acceptance for orphaned tenant rows; organization mismatches between wallets and payment intents; payment-attempt/event reference mismatches; usage quote/debit/reversal mismatches; invalid or duplicate reservation relationships; campaign, recipient, contact, execution, call-attempt and audio-reference mismatches; invalid group and usage links; incomplete migration records; invalid public indexes; duplicate wallet references; and unvalidated public foreign keys. It reports campaign, reservation, and callback-receipt states as aggregate evidence; receipts awaiting a callback binding are reported for review because receipt intake can precede binding.

The existing schema defines wallet balance as the sum of immutable `wallet_entries`, grouped by currency. There is no separate persisted balance to reconcile against, no explicit reversal/refund discriminator, and no held-reservation model in the current schema. The drill records the recomputed ledger projection digest and existing references; it does not invent refund or reservation rules or change restored data. Campaign status is not reinterpreted as a financial or dispatch invariant.

Restore duration is measured for `pg_restore`, integrity validation, decryption, checksum verification and total restore command execution. Successful restore output retains only allow-listed aggregate table counts, state counts, opaque ledger/migration digests, and zero/non-zero integrity findings; detailed foreign-key definitions are not copied into logs. The restore container uses a unique generated password, a dedicated volume, and `--network none`; its credential is not logged and the labeled resources are removed only after identity checks. The restore integration workflow's disposable synthetic schema includes valid relationships plus orphaned-wallet and inconsistent-usage fixtures; both invalid archives must fail and clean up their isolated resources.

## Approval-gated manual acceptance plan

An isolated restoration of an actual production backup has now been executed in a same-host throwaway cluster (Approval 3 evidence below); it is not a substitute for the dedicated recovery VM described here. After W1-10 evidence is available, provision or designate a dedicated recovery VM separate from the production VPS. Keep it out of the production private network, block inbound access except approved operator administration, allow only the approved object-store access from the host, and run the restored database container with no network. Do not install production application/worker services or provider credentials on it.

Before restore, record the selected backup timestamp, manifest metadata, ciphertext size and checksum. Run verify-only first. Record recovery-host CPU/RAM/disk capacity and free space, plus the backup and decrypted archive sizes. Proceed only if the owner and operator confirm that the dedicated host has enough capacity for the restored PostgreSQL data, indexes, temporary ciphertext/archive and safety margin; current VPS resource figures and the production backup size are not available from the public health endpoint, so a numeric capacity claim is not made here.

Run only after owner approval of the concrete selected backup and recovery VM:

```bash
# On the owner-approved dedicated recovery VM. Use its approved read-only
# GitHub authentication; do not put a token in the command, environment dump,
# or evidence. The source checkout is pinned to the deployed release SHA.
umask 077
RELEASE_SHA='<approved-deployed-release-sha>'
WORK_DIR="/var/tmp/truevine-w6-03-${RELEASE_SHA}"
mkdir -m 700 "$WORK_DIR"
git clone --filter=blob:none --no-checkout https://github.com/Truevinecloud/TruevineVoice.git "$WORK_DIR/source"
git -C "$WORK_DIR/source" fetch --depth=1 origin "$RELEASE_SHA"
git -C "$WORK_DIR/source" checkout --detach "$RELEASE_SHA"
test "$(git -C "$WORK_DIR/source" rev-parse HEAD)" = "$RELEASE_SHA"
cd "$WORK_DIR/source"

# Use the private recovery-only environment and identity on this host.
set +x
set -a
. /etc/truevine/recovery.env
set +a

# Read-only inventory; record the chosen UTC backup timestamp.
bash infrastructure/backup/restore.sh --list
BACKUP_TS='<approved-backup-timestamp>'

# Verify-only: downloads, checks ciphertext checksum, decrypts, checks plaintext
# checksum and archive structure, then scrubs its staging plaintext. No DB restore.
bash infrastructure/backup/restore.sh --backup "$BACKUP_TS"

# Actual isolated restoration and integrity validation. Do not run before owner approval.
# Pull on the isolated recovery host only, after review of this official image.
docker pull postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff
bash infrastructure/backup/restore.sh --backup "$BACKUP_TS" --restore
```

Record production portal and API health before the drill. Time the end-to-end drill from authorization of the simulated incident through verified evidence and cleanup, including host preparation and key retrieval. Record selected timestamp, source server and dump-client versions, verify-only client version, isolated server and restore-client versions, checksum verification, decryption, actual `pg_restore` duration and integrity-validation duration. Retain only sanitized metadata and aggregate evidence. `restore.sh` uses the pinned PostgreSQL 18.7 image in a networkless container with a separate volume, identity-checked cleanup and private staging. If resource ownership cannot be verified, retain it for operator investigation.

### Stop conditions

Stop without reporting success if the backup or manifest is missing, the timestamp is invalid, the checksum or decryption fails, `pg_restore` fails, required application tables are absent, any integrity count is non-zero, resource isolation is uncertain, capacity is inadequate, or cleanup cannot verify ownership. Do not retry against production, restore into a production database, alter the restored records, or run provider/notification services.

After the run, independently verify that no resources bearing the reported `truevine.restore.run` label remain on the recovery host, securely remove the approved recovery working directory (including its Git checkout) according to owner policy, and retain or destroy key material only under the owner-approved key custody procedure. Recheck production portal/API health without writing data. Record measured timestamps and durations, selected backup creation timestamp, checksum result, integrity result, cleanup evidence and any production health change.

## Production drill evidence — Approvals 2–3 (2026-12-08)

- Backup (Approval 2): native PostgreSQL 18.7 custom-format dump of `truevine_voice` taken
  2026-12-08T09:03:35Z from deployed release `97f1a7a7c2ec56205270af0515a40ab60cf0ec1d`;
  424,798 bytes, root:0600 in a root:0700 directory, `PGDMP` magic, 411 archive entries,
  SHA-256 `b949886dc3009bbdd8434dc4e57c3c2ec2ff4b3790d3496da0f085b3758af2ec`; dump elapsed 1s.
  An independent terminal re-check (sidecar `sha256sum --check`, stat, magic, list count) passed.
  The first scripted run exited 3 solely on a wrong admin health path (`3002/` instead of
  `3002/admin`); supplementary verification recorded admin root 404 (expected basePath behaviour)
  and `/admin` 200. Every backup-specific check passed.
- Restore (Approval 3): a uniquely labelled throwaway PostgreSQL 18 cluster was created on the
  production host with a private socket directory, port 55433, TCP listening disabled and
  `max_connections=10`. Because the archive is correctly root:0600, the restore streamed a
  checksum-verified protected copy inside the throwaway directory (removed with it during cleanup)
  instead of changing the original permissions. `pg_restore` elapsed 1s; total drill 6s at the
  current 12 MB database size — drill timings only, not an RTO claim. Restored evidence:
  51 base tables; 39/39 migrations applied, none unfinished or rolled back (latest
  `20261207120000_settlement_provider_duration_and_pricing_snapshot`); 623 constraints
  (88 foreign keys, 0 unvalidated), 145 indexes (0 invalid/unready), 40 triggers; filtered
  `restore-integrity` X/TI counts all zero. Restored aggregates matched backup-time evidence
  (wallet entries 0, campaigns 3 DRAFT, executions/attempts/reservations/tariffs/payments/
  reconciliations/quotes all 0; price-snapshot mismatch count 0 across 0 executions).
  Cleanup stopped the throwaway cluster, removed only its labelled directory, and production
  health/API uptime were unchanged.
- Limitations: financial and operational tables were empty, so populated financial recovery
  remains unproven. The drill used a same-host throwaway cluster, not a dedicated recovery VM
  or the networkless container path above. The backup is a local plaintext PGDMP in a
  root-only directory, not the W1-10 encrypted off-site backup. `--no-owner` restoration into a
  throwaway superuser does not reproduce production roles, ownership or privileges (extensions
  `citext` and `plpgsql` did restore). No Section 31 RTO/RPO target exists in-tree to measure
  against; no recovery-time target is inferred from these timings.

## Acceptance status

Implementation does not equal W6-03 acceptance. The task remains **In Progress** pending W1-10 dependency evidence, authoritative Section 31/RTO/RPO requirements, owner approval of the selected isolated recovery environment, and a successful approved isolated restoration of an actual encrypted production backup with wallet, campaign, tenant and foreign-key integrity evidence and measured recovery time. The 2026-12-08 Approval 3 drill (above) supplies an approved isolated restoration of an actual production backup with integrity evidence and measured timings at the current near-empty data volume; it does not satisfy the encrypted off-site (W1-10), dedicated recovery environment, Section 31, or populated-financial-recovery elements.

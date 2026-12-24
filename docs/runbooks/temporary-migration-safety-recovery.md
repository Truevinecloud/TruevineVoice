# Temporary migration-safety recovery workstation

**Status:** Proposed procedure; not operationally approved.

This runbook implements the review boundary proposed by
[ADR 0044](../adr/0044-temporary-migration-safety-recovery.md). Owner approval
`TV-MVP-RECOVERY-20261224-001` authorizes preparation and diagnostics only. It
does not authorize production access, a production backup, migration execution,
or deployment.

This is a one-time migration-safety procedure. It is not W1-10 or W6-03
acceptance. W1-10 and W6-03 remain deferred and incomplete.

## Hard boundaries

- Do not use Cloudflare R2 or any replacement R2 credential.
- Do not provision cloud resources or paid services.
- Do not connect the recovery container to production.
- Do not copy `.env`, database passwords, provider credentials, SSH private
  keys, age private keys or customer rows into GitHub, the repository, logs or
  chat.
- Do not run `prisma migrate deploy`, direct SQL or any migration command
  against production outside the protected deployment workflow.
- Do not delete Docker resources that were not created and positively identified
  by the current run.
- Do not mark W1-10, W6-03 or the production release gate accepted.

## 1. Workstation readiness

Run these read-only checks from an elevated owner PowerShell session where
required. Record only sanitized values:

```powershell
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
Get-Volume -DriveLetter C |
  Select-Object DriveLetter,FileSystem,Size,SizeRemaining,HealthStatus
$os | Select-Object Caption,Version,BuildNumber,OSArchitecture
$cs | Select-Object Manufacturer,Model,TotalPhysicalMemory,HypervisorPresent
wsl.exe --status
wsl.exe --version
wsl.exe --list --verbose
docker version
docker context show
docker info
Get-BitLockerVolume -MountPoint C |
  Select-Object MountPoint,VolumeStatus,ProtectionStatus,EncryptionMethod,
    EncryptionPercentage,LockStatus
age --version
age-keygen --version
```

Acceptance requires:

- a real Ubuntu/Debian WSL2 distribution, not only `docker-desktop`;
- Docker Desktop's Linux engine and the approved pinned image;
- BitLocker enabled and protected, or a separately reviewed equivalent;
- at least 20 GiB free on the Linux recovery filesystem after image staging;
- at least one available CPU, 2 GiB available memory and 250,000 free inodes;
- `age`, `age-keygen`, `bash`, `sha256sum`, `pg_restore`, `pg_dump`, `stat`,
  `shred`, `od`, `tar`, `node` and `docker` available inside the Linux
  environment;
- a local non-synchronised recovery directory; and
- private age identity custody separate from the encrypted recovery copy.

The current diagnostic session found Docker Desktop's Linux engine running,
8 CPUs, approximately 5.7 GB reported Docker memory, Windows 11 Pro, age
1.4.0, approximately 10.8 GB free on C:, and only the internal
`docker-desktop` WSL distribution. BitLocker could not be read without
elevation. These results are **not an acceptance**: free space is below the
20 GiB floor, the operator Linux distribution is missing and BitLocker is
unverified.

Do not prune Docker images, volumes or containers to create capacity without a
separate owner-approved inventory and deletion decision. Existing resources
are not this run's resources.

## 2. Synthetic encrypted backup and restore

The synthetic test must run before any production access. It uses only a
throwaway PostgreSQL instance, synthetic rows and a local test store:

```bash
export BACKUP_TESTS_REQUIRED=1
npm run test:backup
```

The test must exercise encryption, checksum verification, verify-only restore,
isolated populated restore, integrity checks, name-collision refusal,
ownership-checked cleanup and tamper rejection. A skip is a failure for this
acceptance.

The pinned recovery image is:

```text
postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff
```

Before a local synthetic restore, record the image digest and use a uniquely
labelled container and volume with `--network none`. Do not use a production
volume, the development Compose volume or a shared resource name.

## 3. Production backup preparation — approval gate

Do not run this section until the Platform Owner has separately approved
read-only production database access, the Tech Lead/DevOps reviewer has
approved the exact procedure and the Security reviewer has accepted key and
storage custody.

The owner generates an age identity on the approved custody system and gives
production only the public recipient. The private identity must not be
installed on production. The recovery copy must contain only:

- the encrypted PostgreSQL dump;
- the encrypted non-secret configuration archive; and
- the encrypted manifest.

The current repository contract uses the classic native X25519 recipient so the
production and recovery clients remain compatible. With age 1.4 or newer,
generate it explicitly with `-pq=false`; do not paste the identity or recipient
into the command transcript:

```bash
umask 077
age-keygen -pq=false -o '<private-custody-path>/recovery.agekey'
age-keygen -y '<private-custody-path>/recovery.agekey' \
  > '<private-custody-path>/recipient.txt'
```

Install only `recipient.txt` on production through the approved private
operator channel. Keep `recovery.agekey` in separate owner custody.

The production preflight is read-only:

```bash
sudo -u truevine-backup \
  env BACKUP_PG_BIN_DIR=/usr/lib/postgresql/18/bin \
      BACKUP_PG_HOST=/var/run/postgresql \
      BACKUP_PG_PORT=5432 \
      BACKUP_PG_DB=truevine_voice \
      BACKUP_PG_ROLE=truevine_backup \
  bash /opt/truevine-backup/current/infrastructure/backup/postgres-preflight.sh
```

The backup must use the approved PostgreSQL 18 client and encrypt before
transfer. The ordinary `local` store is only a test/simulation backend. The
temporary procedure uses `BACKUP_STORE=local-encrypted`, which publishes the
dump, configuration archive and manifest as age-encrypted objects in the local
filesystem store and verifies their readback. If that encrypted object
contract fails, stop; do not improvise a replacement backup command.

Record privately:

- selected UTC timestamp;
- source PostgreSQL and dump-client versions;
- dump, ciphertext and configuration sizes;
- ciphertext and manifest SHA-256 values;
- destination storage and BitLocker evidence;
- transfer re-checksum; and
- the custody reference for the age identity.

## 4. Verify-only recovery

On the owner workstation's approved Linux environment, with the backup copied
locally and no production network route:

```bash
umask 077
export BACKUP_STORE=local-encrypted
export BACKUP_LOCAL_DIR='<private-non-synchronised-recovery-directory>'
export BACKUP_PG_DB=truevine_voice
export BACKUP_KEYFILE='<private-age-identity-path>'
export BACKUP_PG_BIN_DIR='<approved-postgresql-18-client-directory>'

bash infrastructure/backup/restore.sh --list
bash infrastructure/backup/restore.sh --backup '<approved-backup-timestamp>'
```

Require ciphertext checksum, decryption, plaintext checksum, archive
readability and the explicit `VERIFY OK`/`no database was touched` result.
Delete any temporary plaintext and retain only sanitized evidence.

## 5. Populated isolated restore and restore-forward rehearsal

The normal `restore.sh --restore` path creates and cleans a labelled
networkless instance. For migration-specific restore-forward testing, retain
the uniquely identified isolated instance under the run's private control,
restore the dump, then apply only the candidate migration to that isolated
copy:

1. Create a new uniquely named volume and container from the pinned image with
   `--network none`.
2. Verify the container label, volume label, exact identity and network mode.
3. Copy the decrypted dump into the isolated container and run `pg_restore`
   with `--exit-on-error --no-owner --no-privileges`.
4. Run the exact migration SQL from
   `packages/database/prisma/migrations/20261223190000_platform_tariff_creator/migration.sql`
   only inside that isolated database, or use the separately reviewed
   disposable `prisma migrate deploy` rehearsal.
5. Run `infrastructure/scripts/restore-integrity.sql` with
   `ON_ERROR_STOP=1`.
6. Require zero `X` and `TI` findings, preserved synthetic/production-point
   aggregate counts, successful migration completion and no unexpected
   constraint/index state.
7. Record `pg_restore`, migration, integrity and total durations.
8. Stop the container and remove only the captured, positively identified
   labelled resources. Independently verify that no resource bearing the run
   label remains.

Never restore over production. Never change restored data to make an
integrity check pass. Any cleanup ownership ambiguity is a failure and leaves
the resource for operator investigation.

## 6. Production release decision

The release approver may consider dispatch only after the evidence package is
complete and the proposed ADR has been accepted by the required reviewers.
The existing protected workflow remains the only migration path:

```bash
gh workflow run deploy.yml -R Truevinecloud/TruevineVoice --ref main \
  -f release_sha=4d0fe5e187b90e0674e4258efe9f941a65a3e9d2 \
  -f authorize_production=true
```

The command above is illustrative and is **not authorized by this runbook**.
Before any dispatch, re-confirm the exact current `main` SHA, successful
main-push CI, production environment approval, migration authorization,
rollback baseline and all evidence. Do not dispatch from this preparation
procedure.

## Review sign-off record

The following four approvals are required before this procedure can be used:

| Reviewer                      | Required approval                                                                                         |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| Platform Owner                | One-time scope, residual workstation risk, no RTO/RPO claim, W1-10/W6-03 remain incomplete                |
| Tech Lead/DevOps              | SQL checksum, migration compatibility, restore-forward, integrity, capacity, cleanup and rollback         |
| Security reviewer             | BitLocker, WSL2/Docker isolation, key custody, non-synchronised storage and plaintext cleanup limitations |
| Protected production reviewer | Normal production environment approval after all evidence and current migration authorization             |

No reviewer may sign for another person. A missing, expired or contradictory
approval stops the release.

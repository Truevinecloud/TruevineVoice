#!/usr/bin/env bash
#
# Truevine Voice — restore a backup taken by backup.sh.
#
# Default mode is VERIFY ONLY: it downloads, decrypts, checksums and inspects the
# archive without touching any database. Restoring requires an explicit
# --restore flag, and by default only into an isolated throwaway instance - the
# same safety model as infrastructure/scripts/db-verify.sh.
#
# Verification is two independent checks against the manifest recorded at backup
# time: the downloaded ciphertext (cipher_sha256) and the decrypted dump
# (dump_sha256). The decrypted dump is removed from disk on every exit path.
#
# Usage:
#   restore.sh --latest                     verify the newest off-server backup
#   restore.sh --backup 20261016T020000Z     verify a specific backup
#   restore.sh --latest --restore           ALSO restore into an isolated instance
#   restore.sh --latest --list              list what is available
#
# Environment is the same as backup.sh. BACKUP_KEYFILE is required.
#
# Exit codes: 0 ok, 1 usage, 2 precondition, 6 verify
#
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=lib/common.sh
. "$HERE/lib/common.sh"

usage() { sed -n '3,18p' "$0" | sed 's/^# \{0,1\}//'; exit "$EXIT_USAGE"; }

LATEST=0
BACKUP_TS=""
DO_RESTORE=0
DO_LIST=0

while [ $# -gt 0 ]; do
  case "$1" in
    --latest)  LATEST=1 ;;
    --backup)  BACKUP_TS="${2:-}"; shift ;;
    --restore) DO_RESTORE=1 ;;
    --list)    DO_LIST=1 ;;
    -h|--help) usage ;;
    *) err "unknown argument: $1"; usage ;;
  esac
  shift
done

log "restore command starting"

case "${BACKUP_STORE:-}" in
  s3|local|local-encrypted) : ;;
  *) die "$EXIT_PRECONDITION" "BACKUP_STORE must be 's3', 'local' or 'local-encrypted'" ;;
esac
[ -n "${BACKUP_KEYFILE:-}" ] || die "$EXIT_PRECONDITION" "BACKUP_KEYFILE is not set"
[ -f "$BACKUP_KEYFILE" ]     || die "$EXIT_PRECONDITION" "BACKUP_KEYFILE does not exist"

# Same key-permissions rule as backup.sh: a private key readable by group or
# other is a finding, not something to work around.
key_mode=$(stat -c '%a' "$BACKUP_KEYFILE" 2>/dev/null || echo "")
if [ -n "$key_mode" ] && [ "$(( 8#$key_mode & 8#077 ))" -ne 0 ]; then
  die "$EXIT_PRECONDITION" "BACKUP_KEYFILE mode is $key_mode; it must not be readable by group or other"
fi
# Same extraction as backup.sh: age-keygen comments the public key line.
BACKUP_RECIPIENT=$(sed -n 's/^[[:space:]#]*public key:[[:space:]]*\(age1[0-9a-z]*\).*/\1/p' "$BACKUP_KEYFILE" | head -1 || true)
[ -n "$BACKUP_RECIPIENT" ] || die "$EXIT_PRECONDITION" "BACKUP_KEYFILE has no public key line"
umask 077
BACKUP_WORK_DIR=$(mktemp -d "${BACKUP_WORK_DIR:-${TMPDIR:-/tmp}}/truevine-restore-XXXXXX")
own_work_dir
# Staging holds the DECRYPTED production dump. Remove it on every exit path so a
# plaintext database is never left sitting in /tmp after a routine verification.
RESTORE_VOLUME_MOUNTPOINT=""
RESTORE_VOLUME_CREATED_AT=""
RESTORE_CONTAINER_ID=""
RESTORE_VOLUME_OWNED=0
RESTORE_CONTAINER_OWNED=0
integrity_output=""
restore_exit_cleanup() {
  local status=$?
  [ -z "$integrity_output" ] || rm -f -- "$integrity_output"
  if declare -F cleanup_restore_resources >/dev/null; then
    cleanup_restore_resources || status=1
  fi
  release_work_dir || status=1
  RESTORE_DB_PASSWORD=""
  return "$status"
}
trap restore_exit_cleanup EXIT

# KEY_PREFIX and CONFIG_PREFIX are set once by lib/common.sh; redeclaring them
# here fails with "readonly variable" and aborts the run.

manifest_pattern='^[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z\.manifest\.json$'
if [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; then
  manifest_pattern='^[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z\.manifest\.json\.age$'
fi

if [ "$DO_LIST" = 1 ]; then
  log "available backups under $KEY_PREFIX"
  store_list "$KEY_PREFIX" | awk -v pattern="$manifest_pattern" '$0 ~ pattern {print substr($0, 1, 16)}' | sort -r | sed 's/^/  /'
  exit "$EXIT_OK"
fi

# Resolve which backup to use.
if [ "$LATEST" = 1 ]; then
  BACKUP_TS=$(store_list "$KEY_PREFIX" | awk -v pattern="$manifest_pattern" '$0 ~ pattern {print substr($0, 1, 16)}' | sort -r | sed -n '1p')
  [ -n "$BACKUP_TS" ] || die "$EXIT_VERIFY" "no backups found under $KEY_PREFIX"
elif [ -n "$BACKUP_TS" ]; then
  :
else
  usage
fi
[[ "$BACKUP_TS" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] \
  || die "$EXIT_VERIFY" "invalid backup timestamp; refusing to derive object or staging paths"
if [ -n "${BACKUP_VERIFY_MAX_AGE_HOURS:-}" ]; then
  [[ "$BACKUP_VERIFY_MAX_AGE_HOURS" =~ ^[1-9][0-9]{0,3}$ ]] \
    || die "$EXIT_PRECONDITION" "invalid verification freshness threshold"
  utc="${BACKUP_TS:0:4}-${BACKUP_TS:4:2}-${BACKUP_TS:6:2}T${BACKUP_TS:9:2}:${BACKUP_TS:11:2}:${BACKUP_TS:13:2}Z"
  backup_epoch=$(date -u -d "$utc" +%s 2>/dev/null) \
    || die "$EXIT_VERIFY" "invalid recovery point timestamp"
  backup_age=$(( $(date +%s) - backup_epoch ))
  (( backup_age >= 0 && backup_age <= BACKUP_VERIFY_MAX_AGE_HOURS * 3600 )) \
    || die "$EXIT_VERIFY" "selected recovery point is stale or future-dated"
fi
log "selected backup: $BACKUP_TS"

DUMP_KEY="$KEY_PREFIX/$BACKUP_TS.dump.age"
MANIFEST_KEY="$KEY_PREFIX/$BACKUP_TS.manifest.json"
if [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; then
  MANIFEST_KEY="$MANIFEST_KEY.age"
fi
store_exists "$DUMP_KEY" || die "$EXIT_VERIFY" "backup object not found: $DUMP_KEY"
recovery_started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
recovery_start=$(date +%s)

# 1. fetch ciphertext and manifest
cipher="$BACKUP_WORK_DIR/$BACKUP_TS.dump.age"
manifest="$BACKUP_WORK_DIR/$BACKUP_TS.manifest.json"
log "downloading ciphertext"
store_get "$DUMP_KEY" "$cipher"
if [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; then
  store_get "$MANIFEST_KEY" "$manifest.age"
  decrypt_file "$manifest.age" "$manifest"
  store_get "$CONFIG_PREFIX/config-$BACKUP_TS.tar.gz.age" "$BACKUP_WORK_DIR/config.tar.gz.age"
  config_hash=$(node -e '
    const m = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    if (!/^[0-9a-f]{64}$/.test(m.config_cipher_sha256)) process.exit(1);
    process.stdout.write(m.config_cipher_sha256);
  ' "$manifest" 2>/dev/null) || die "$EXIT_VERIFY" "invalid configuration checksum in manifest"
  verify_sha256 "$BACKUP_WORK_DIR/config.tar.gz.age" "$config_hash"
  decrypt_file "$BACKUP_WORK_DIR/config.tar.gz.age" "$BACKUP_WORK_DIR/config.tar.gz"
  tar -tzf "$BACKUP_WORK_DIR/config.tar.gz" >/dev/null 2>&1 \
    || die "$EXIT_VERIFY" "configuration archive is unreadable"
elif store_exists "$MANIFEST_KEY"; then
  store_get "$MANIFEST_KEY" "$manifest"
else
  die "$EXIT_VERIFY" "manifest missing for $BACKUP_TS; refusing to restore without it"
fi

manifest_timestamp=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(typeof m.timestamp === "string" ? m.timestamp : "")' "$manifest")
manifest_database=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(typeof m.database === "string" ? m.database : "")' "$manifest")
manifest_cipher_bytes=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(Number.isSafeInteger(m.cipher_bytes) ? String(m.cipher_bytes) : "")' "$manifest")
manifest_dump_bytes=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(Number.isSafeInteger(m.dump_bytes) ? String(m.dump_bytes) : "")' "$manifest")
manifest_format=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(typeof m.format === "string" ? m.format : "")' "$manifest")
manifest_encrypted=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(m.encrypted))' "$manifest")
manifest_cipher=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(typeof m.cipher === "string" ? m.cipher : "")' "$manifest")
[ "$manifest_timestamp" = "$BACKUP_TS" ] || die "$EXIT_VERIFY" "manifest timestamp does not match the selected backup"
[ "$manifest_database" = "${BACKUP_PG_DB:-truevine_voice}" ] || die "$EXIT_VERIFY" "manifest database does not match the configured restore target"
[[ "$manifest_cipher_bytes" =~ ^[1-9][0-9]*$ && "$manifest_dump_bytes" =~ ^[1-9][0-9]*$ ]] \
  || die "$EXIT_VERIFY" "manifest backup sizes are invalid"
[ "$manifest_format" = PGDMP ] && [ "$manifest_encrypted" = true ] && [ "$manifest_cipher" = "age/ChaCha20-Poly1305" ] \
  || die "$EXIT_VERIFY" "manifest does not identify an encrypted custom-format dump"
log "backup creation timestamp: $manifest_timestamp"
if [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; then
  version_evidence=$(node -e '
    const manifest = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    if (typeof manifest.server_version_num !== "string" ||
        !/^18[0-9]{4}$/.test(manifest.server_version_num) ||
        typeof manifest.dump_client_version !== "string" ||
        !/^pg_dump \(PostgreSQL\) 18\.\d+(?: [\w ().~+-]+)?$/.test(manifest.dump_client_version)) process.exit(1);
    console.log(`source server_version_num=${manifest.server_version_num} dump client=${manifest.dump_client_version}`);
  ' "$manifest" 2>/dev/null) || die "$EXIT_VERIFY" "invalid PostgreSQL source version evidence"
  log "$version_evidence"
fi

# 2. integrity of the ciphertext in transit.
#
# Checked against cipher_sha256, which backup.sh records at upload time. An
# earlier version compared the downloaded object to its own hash, which can never
# fail, and so logged a reassuring "sha256 verified" for a file it had in fact
# checked nothing about.
cipher_check_start=$(date +%s)
expected_cipher_sha=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(m.cipher_sha256||"")' "$manifest")
[ -n "$expected_cipher_sha" ] \
  || die "$EXIT_VERIFY" "manifest has no cipher_sha256; refusing to trust an object against a manifest that cannot vouch for it"
verify_sha256 "$cipher" "$expected_cipher_sha"
cipher_bytes=$(stat -c %s "$cipher")
[ "$cipher_bytes" = "$manifest_cipher_bytes" ] || die "$EXIT_VERIFY" "ciphertext size does not match the backup manifest"
cipher_check_end=$(date +%s)
cipher_check_seconds=$((cipher_check_end - cipher_check_start))
log "ciphertext checksum verification duration: ${cipher_check_seconds}s"
log "ciphertext fetched: $(stat -c %s "$cipher") bytes"

# 3. decrypt. A wrong key or tampered object fails here, loudly.
plain="$BACKUP_WORK_DIR/$BACKUP_TS.dump"
log "decrypting"
decrypt_start=$(date +%s)
decrypt_file "$cipher" "$plain"
decrypt_end=$(date +%s)
decrypt_seconds=$((decrypt_end - decrypt_start))
log "decryption duration: ${decrypt_seconds}s"

# 4. integrity of the plaintext against the manifest recorded at backup time.
# This is the check that catches a truncated upload or a swapped object.
dump_check_start=$(date +%s)
expected_sha=$(node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(m.dump_sha256||"")' "$manifest")
[ -n "$expected_sha" ] || die "$EXIT_VERIFY" "manifest has no dump_sha256"
verify_sha256 "$plain" "$expected_sha"
dump_check_end=$(date +%s)
dump_check_seconds=$((dump_check_end - dump_check_start))
log "decrypted dump checksum verification duration: ${dump_check_seconds}s"
dump_bytes=$(stat -c %s "$plain")
[ "$dump_bytes" = "$manifest_dump_bytes" ] || die "$EXIT_VERIFY" "decrypted dump size does not match the backup manifest"
log "verified decrypted archive size: ${dump_bytes} bytes"

# 5. structural validity
[ "$(head -c 5 "$plain")" = "PGDMP" ] || die "$EXIT_VERIFY" "decrypted archive is not a custom-format dump"
if [ "$DO_RESTORE" = 0 ]; then
  restore_client="${BACKUP_PG_BIN_DIR:+$BACKUP_PG_BIN_DIR/}pg_restore"
  require_cmd "$restore_client"
  restore_client_version=$("$restore_client" --version 2>/dev/null) \
    || die "$EXIT_VERIFY" "could not record restore client version"
  if [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; then
    [[ "$restore_client_version" =~ ^pg_restore\ \(PostgreSQL\)\ 18\. ]] \
      || die "$EXIT_VERIFY" "encrypted recovery verification requires a PostgreSQL 18 restore client"
  fi
  log "restore client: $restore_client_version"
  toc_out=$("$restore_client" --list < "$plain" 2>/dev/null) \
    || die "$EXIT_VERIFY" "pg_restore could not read the archive; check the client version"
  entries=$(printf '%s\n' "$toc_out" | grep -cE '^[0-9]+;' || true)
  [ "$entries" -gt 0 ] || die "$EXIT_VERIFY" "pg_restore read the archive but it contains no objects"
  log "archive table of contents: $entries entries"
  scrub_plaintext "$plain"
  log "VERIFY OK: $BACKUP_TS decrypts, matches its manifest sha256, and is a valid archive"
  log "no database was touched. Re-run with --restore to restore into an isolated instance."
  exit "$EXIT_OK"
fi

# 6. restore into an ISOLATED instance only.
#
# This never restores over production. Restoring over the live database is a
# separate, supervised operation with its own approval, because it discards
# every write made after the backup was taken.
log "restoring into an isolated instance (production is not touched)"
PINNED_PG_IMAGE=postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff
PG_IMAGE="${BACKUP_PG_IMAGE:-$PINNED_PG_IMAGE}"
if [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; then
  [ "$PG_IMAGE" = "$PINNED_PG_IMAGE" ] \
    || die "$EXIT_PRECONDITION" "encrypted recovery restore requires a reviewed PostgreSQL 18.7 Alpine image digest"
fi
PG_DB="${BACKUP_PG_DB:-truevine_voice}"
[[ "$BACKUP_TS" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] \
  || die "$EXIT_VERIFY" "invalid backup timestamp; refusing to derive Docker resource names"
require_cmd docker od
RUN_NONCE=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
[ "${#RUN_NONCE}" = 32 ] || die "$EXIT_PRECONDITION" "could not generate a unique restore run id"
RUN_LABEL="truevine-restore-${BACKUP_TS}-$$-${RUN_NONCE}"
CONTAINER="truevine-restore-${BACKUP_TS}-$$-${RUN_NONCE}"
VOLUME="${CONTAINER}-vol"
RESTORE_DB_PASSWORD=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
[ "${#RESTORE_DB_PASSWORD}" = 64 ] || die "$EXIT_PRECONDITION" "could not generate isolated restore credentials"

# Never remove a resource merely because its name looks familiar. Ownership is
# established only after Docker reports the exact run label and expected
# isolation settings. If inspection itself is ambiguous, cleanup fails closed.
container_is_owned() {
  local inspected_id inspected_name inspected_label network mount
  [ -n "$RESTORE_CONTAINER_ID" ] || return 1
  inspected_id=$(docker inspect --format '{{.Id}}' "$RESTORE_CONTAINER_ID" 2>/dev/null) || return 1
  inspected_name=$(docker inspect --format '{{.Name}}' "$RESTORE_CONTAINER_ID" 2>/dev/null) || return 1
  inspected_label=$(docker inspect --format '{{ index .Config.Labels "truevine.restore.run" }}' "$RESTORE_CONTAINER_ID" 2>/dev/null) || return 1
  network=$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$RESTORE_CONTAINER_ID" 2>/dev/null) || return 1
  mount=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql"}}{{.Name}}{{end}}{{end}}' "$RESTORE_CONTAINER_ID" 2>/dev/null) || return 1
  [ "$inspected_id" = "$RESTORE_CONTAINER_ID" ] && [ "$inspected_name" = "/$CONTAINER" ] \
    && [ "$inspected_label" = "$RUN_LABEL" ] && [ "$network" = "none" ] && [ "$mount" = "$VOLUME" ]
}

volume_is_owned() {
  local inspected_name inspected_label inspected_mountpoint inspected_created_at inspected_driver inspected_scope
  [ "$RESTORE_VOLUME_OWNED" = 1 ] || return 1
  inspected_name=$(docker volume inspect --format '{{.Name}}' "$VOLUME" 2>/dev/null) || return 1
  inspected_label=$(docker volume inspect --format '{{ index .Labels "truevine.restore.run" }}' "$VOLUME" 2>/dev/null) || return 1
  inspected_mountpoint=$(docker volume inspect --format '{{.Mountpoint}}' "$VOLUME" 2>/dev/null) || return 1
  inspected_created_at=$(docker volume inspect --format '{{.CreatedAt}}' "$VOLUME" 2>/dev/null) || return 1
  inspected_driver=$(docker volume inspect --format '{{.Driver}}' "$VOLUME" 2>/dev/null) || return 1
  inspected_scope=$(docker volume inspect --format '{{.Scope}}' "$VOLUME" 2>/dev/null) || return 1
  [ "$inspected_name" = "$VOLUME" ] && [ "$inspected_label" = "$RUN_LABEL" ] \
    && [ "$inspected_mountpoint" = "$RESTORE_VOLUME_MOUNTPOINT" ] \
    && [ "$inspected_created_at" = "$RESTORE_VOLUME_CREATED_AT" ] \
    && [ "$inspected_driver" = "local" ] && [ "$inspected_scope" = "local" ] \
    && [ -n "$inspected_mountpoint" ] && [ -n "$inspected_created_at" ]
}

cleanup_restore_resources() {
  local cleanup_failed=0
  if [ "$RESTORE_CONTAINER_OWNED" = 1 ]; then
    if container_is_owned; then
      docker rm -f "$RESTORE_CONTAINER_ID" >/dev/null || cleanup_failed=1
    else
      err "refusing to remove restore container: ownership could not be verified"
      cleanup_failed=1
    fi
  fi
  if [ "$RESTORE_VOLUME_OWNED" = 1 ]; then
    if volume_is_owned; then
      docker volume rm "$VOLUME" >/dev/null || cleanup_failed=1
    else
      err "refusing to remove restore volume: ownership could not be verified"
      cleanup_failed=1
    fi
  fi
  return "$cleanup_failed"
}

# A name collision is a hard stop. The random name reduces the chance of one;
# the inspect checks ensure even a collision can never be adopted or replaced.
if docker inspect "$CONTAINER" >/dev/null 2>&1; then
  die "$EXIT_VERIFY" "restore container name already exists; refusing to use or remove it"
fi
if docker volume inspect "$VOLUME" >/dev/null 2>&1; then
  die "$EXIT_VERIFY" "restore volume name already exists; refusing to use or remove it"
fi

require_cmd docker

# --network none: no route to or from anywhere, least of all production.
docker volume create --label "truevine.restore.run=$RUN_LABEL" "$VOLUME" >/dev/null
RESTORE_VOLUME_OWNED=1
RESTORE_VOLUME_MOUNTPOINT=$(docker volume inspect --format '{{.Mountpoint}}' "$VOLUME") \
  || die "$EXIT_VERIFY" "could not inspect newly created restore volume"
RESTORE_VOLUME_CREATED_AT=$(docker volume inspect --format '{{.CreatedAt}}' "$VOLUME") \
  || die "$EXIT_VERIFY" "could not inspect newly created restore volume identity"
volume_is_owned || die "$EXIT_VERIFY" "new restore volume ownership could not be verified"
RESTORE_CONTAINER_ID=$(docker run -d --name "$CONTAINER" --network none \
  --mount "type=volume,src=$VOLUME,dst=/var/lib/postgresql" \
  --label "truevine.restore.run=$RUN_LABEL" \
  -e POSTGRES_PASSWORD="$RESTORE_DB_PASSWORD" -e POSTGRES_DB="$PG_DB" \
  "$PG_IMAGE") || die "$EXIT_VERIFY" "could not start isolated restore container"
RESTORE_CONTAINER_OWNED=1
container_is_owned || die "$EXIT_VERIFY" "new restore container ownership or isolation could not be verified"
log "isolated restore run label: $RUN_LABEL"

ready=0
for _ in $(seq 1 90); do
  # `pg_isready` is NOT sufficient: the postgres image runs a temporary server
  # while initialising, and pg_isready succeeds against it, so a restore could
  # start and then fail with "the database system is shutting down". Require a
  # real query to succeed instead.
  if docker exec -e "PGPASSWORD=$RESTORE_DB_PASSWORD" "$RESTORE_CONTAINER_ID" psql -U postgres -d "$PG_DB" -tAc 'SELECT 1' >/dev/null 2>&1; then
    ready=1; break
  fi
  sleep 1
done
[ "$ready" = 1 ] || { docker logs "$RESTORE_CONTAINER_ID" 2>&1 | tail -20 >&2; die "$EXIT_VERIFY" "restore instance never became ready"; }
isolated_version=$(docker exec "$RESTORE_CONTAINER_ID" psql -XAt -U postgres -d "$PG_DB" -c 'SHOW server_version_num' 2>/dev/null) \
  || die "$EXIT_VERIFY" "could not record isolated server version"
[[ "$isolated_version" =~ ^[0-9]+$ ]] || die "$EXIT_VERIFY" "invalid isolated server version"
if { [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; } &&
   [ "$isolated_version" != 180007 ]; then
  die "$EXIT_VERIFY" "isolated PostgreSQL server is not the approved 18.7 release"
fi
log "isolated PostgreSQL server_version_num=$isolated_version"
restore_client_version=$(docker exec "$RESTORE_CONTAINER_ID" pg_restore --version 2>/dev/null) \
  || die "$EXIT_VERIFY" "could not record isolated restore client version"
log "isolated restore client: $restore_client_version"

docker cp "$plain" "$RESTORE_CONTAINER_ID:/tmp/restore.dump"
# The dump has been handed to the isolated container. It is no longer needed on
# this host, so it goes now rather than at the end of the script.
scrub_plaintext "$plain"

# Retry ONLY the transient connection-state errors. A genuine restore failure
# (corrupt archive, incompatible version) must fail immediately rather than be
# retried five times and then reported as something it is not.
restored=0
restore_err=""
restore_start=$(date +%s)
for attempt in 1 2 3 4 5; do
  if restore_err=$(docker exec -e "PGPASSWORD=$RESTORE_DB_PASSWORD" "$RESTORE_CONTAINER_ID" pg_restore -U postgres -d "$PG_DB" \
        --exit-on-error --no-owner --no-privileges /tmp/restore.dump 2>&1); then
    restored=1; break
  fi
  case "$restore_err" in
    *"shutting down"*|*"starting up"*|*"not yet accepting"*)
      [ "$attempt" = 5 ] && break
      warn "restore instance is still initialising (attempt $attempt); retrying"
      sleep 3
      ;;
    *) break ;;
  esac
done

if [ "$restored" != 1 ]; then
  scrub_plaintext "$plain"
  die "$EXIT_VERIFY" "pg_restore failed"
fi

restore_end=$(date +%s)
restore_seconds=$((restore_end - restore_start))
log "pg_restore duration: ${restore_seconds}s"

# Run the same fail-closed ledger and tenant-relationship assertions as the
# recovery verifier, against this isolated restored database only.
integrity_sql="$HERE/../scripts/restore-integrity.sql"
[ -f "$integrity_sql" ] || die "$EXIT_VERIFY" "restore integrity checks are unavailable"
integrity_output="$BACKUP_WORK_DIR/$BACKUP_TS.integrity"
integrity_start=$(date +%s)
docker cp "$integrity_sql" "$RESTORE_CONTAINER_ID:/tmp/restore-integrity.sql" \
  || die "$EXIT_VERIFY" "could not stage integrity checks into the isolated instance"
if ! docker exec -e "PGPASSWORD=$RESTORE_DB_PASSWORD" "$RESTORE_CONTAINER_ID" psql -v ON_ERROR_STOP=1 -U postgres -d "$PG_DB" -tA -f /tmp/restore-integrity.sql \
    > "$integrity_output" 2>/dev/null; then
  die "$EXIT_VERIFY" "application integrity validation failed to execute"
fi
integrity_findings=$(awk -F'|' '($1 == "TI" || $1 == "X") && ($NF + 0) > 0 { print $2 "=" $NF }' "$integrity_output")
if [ -n "$integrity_findings" ]; then
  die "$EXIT_VERIFY" "application integrity validation failed (${integrity_findings})"
fi
# Preserve only privacy-safe aggregate evidence. The SQL also emits detailed
# FK definitions for internal verifier fingerprints; those are not copied to
# CI/terminal logs. This allow-list contains only counts, states, and digests.
while IFS= read -r evidence_line; do
  case "$evidence_line" in
    R\|*|W\|*|I\|*|X\|*|TI\|*) log "restore evidence: $evidence_line" ;;
  esac
done < "$integrity_output"
integrity_end=$(date +%s)
integrity_seconds=$((integrity_end - integrity_start))
log "integrity validation duration: ${integrity_seconds}s"
log "wallet projection, tenant ownership, campaign relationships and validated foreign keys passed"

tables=$(docker exec -e "PGPASSWORD=$RESTORE_DB_PASSWORD" "$RESTORE_CONTAINER_ID" psql -U postgres -d "$PG_DB" -tAc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';" 2>/dev/null || echo 0)
log "restore complete: $tables table(s) in the isolated instance"

cleanup_restore_resources || die "$EXIT_VERIFY" "isolated restore cleanup failed; resources were retained where ownership was uncertain"
RESTORE_CONTAINER_OWNED=0
RESTORE_VOLUME_OWNED=0
recovery_end=$(date +%s)
recovery_ended_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
recovery_seconds=$((recovery_end - recovery_start))
log "recovery start: $recovery_started_at"
log "recovery end: $recovery_ended_at"
log "total recovery duration: ${recovery_seconds}s"
log "isolated instance discarded; production untouched"
log "RESTORE VERIFIED for $BACKUP_TS"

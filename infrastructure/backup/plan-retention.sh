#!/usr/bin/env bash
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib/common.sh"

# Run outside production. The default inventory uses the recovery reader.
# Applying the policy needs a separate, bucket-specific retention credential.
apply=0
case "${1:-}" in
  '') ;;
  --apply)
    [ "$#" = 1 ] && [ "${BACKUP_STORE:-}" = s3 ] && [ "${AWS_PROFILE:-}" = truevine-retention ] \
      || die "$EXIT_USAGE" "apply requires the off-host truevine-retention profile"
    apply=1
    ;;
  *) die "$EXIT_USAGE" "usage: plan-retention.sh [--apply]" ;;
esac
case "${BACKUP_STORE:-}" in
  s3) : "${BACKUP_BUCKET:?required}" ;;
  local|local-encrypted) : "${BACKUP_LOCAL_DIR:?required}" ;;
  *) die "$EXIT_PRECONDITION" "invalid retention store" ;;
esac
postgres=$(store_list "$KEY_PREFIX")
configs=$(store_list "$CONFIG_PREFIX")
now=$(date -u +%Y%m%dT%H%M%SZ)
manifest_suffix=.manifest.json
if [ "$BACKUP_STORE" = s3 ] || [ "$BACKUP_STORE" = local-encrypted ]; then manifest_suffix+=.age; fi
complete=()
while IFS= read -r name; do
  stamp=${name%"$manifest_suffix"}
  [[ "$name" = "$stamp$manifest_suffix" && "$stamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || continue
  iso="${stamp:0:4}-${stamp:4:2}-${stamp:6:2}T${stamp:9:2}:${stamp:11:2}:${stamp:13:2}Z"
  parsed=$(date -u -d "$iso" +%Y%m%dT%H%M%SZ 2>/dev/null) \
    || die "$EXIT_VERIFY" "invalid recovery point timestamp"
  [ "$parsed" = "$stamp" ] || die "$EXIT_VERIFY" "noncanonical recovery point timestamp"
  if [[ "$stamp" > "$now" ]]; then
    die "$EXIT_VERIFY" "future-dated recovery point in inventory"
  fi
  if grep -Fxq "$stamp.dump.age" <<< "$postgres" &&
    grep -Fxq "config-$stamp.tar.gz.age" <<< "$configs"; then
    complete+=("$stamp")
  fi
done <<< "$postgres"

[ "${#complete[@]}" -gt 0 ] || die "$EXIT_VERIFY" "no complete recovery points"
keep=$(retention_keep_set "${complete[@]}")
[ -n "$keep" ] || die "$EXIT_VERIFY" "retention selection was empty"

printf 'action\ttimestamp\n'
ordered=$(printf '%s\n' "${complete[@]}" | sort -ur)
lock_cutoff=$(date -u -d '3 days ago' +%Y%m%dT%H%M%SZ)
while IFS= read -r stamp; do
  action=expire
  if grep -Fxq "$stamp" <<< "$keep"; then
    action=keep
  elif [[ "$stamp" > "$lock_cutoff" ]]; then
    action=defer
  fi
  printf '%s\t%s\n' "$action" "$stamp"
  if [ "$apply" = 1 ] && [ "$action" = expire ]; then
    for key in "$KEY_PREFIX/$stamp$manifest_suffix" "$KEY_PREFIX/$stamp.dump.age" "$CONFIG_PREFIX/config-$stamp.tar.gz.age"; do
      args=(s3api delete-object --bucket "$BACKUP_BUCKET" --key "$key")
      [ -z "${BACKUP_S3_ENDPOINT:-}" ] || args+=(--endpoint-url "$BACKUP_S3_ENDPOINT")
      aws "${args[@]}" >/dev/null 2>&1 || die "$EXIT_UPLOAD" "retention deletion failed for $stamp"
    done
  fi
done <<< "$ordered"

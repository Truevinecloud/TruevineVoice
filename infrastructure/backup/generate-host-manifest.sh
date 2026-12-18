#!/usr/bin/env bash
#
# Generate a non-secret checksum manifest for the independent signer or
# recovery installation. Run on an independently verified release checkout.
#
# Usage:
#   generate-host-manifest.sh --role signer|recovery RELEASE_ROOT OUTPUT_MANIFEST
#
set -euo pipefail

role=""
if [ "${1:-}" = "--role" ] && [ "$#" -eq 4 ]; then
  role=$2
  release_root=$3
  output_manifest=$4
else
  printf 'usage: %s --role signer|recovery RELEASE_ROOT OUTPUT_MANIFEST\n' "$0" >&2
  exit 1
fi

case "$role" in
  signer)
    paths=(
      infrastructure/backup/mint-r2-upload.mjs
    )
    ;;
  recovery)
    paths=(
      infrastructure/backup/restore.sh
      infrastructure/backup/lib/common.sh
      infrastructure/backup/truevine-backup-verify.service
      infrastructure/backup/truevine-backup-verify.timer
      infrastructure/scripts/restore-integrity.sql
    )
    ;;
  *)
    printf 'invalid role: %s\n' "$role" >&2
    exit 1
    ;;
esac

test -d "$release_root"
for path in "${paths[@]}"; do
  test -f "$release_root/$path" || {
    printf 'missing reviewed backup host artifact: %s\n' "$path" >&2
    exit 1
  }
done

mkdir -p "$(dirname "$output_manifest")"
temporary="${output_manifest}.tmp.$$"
cleanup() {
  rm -f "$temporary"
}
trap cleanup EXIT
(
  cd "$release_root"
  sha256sum "${paths[@]}"
) > "$temporary"
mv -f "$temporary" "$output_manifest"
trap - EXIT
printf 'wrote checksum manifest: %s\n' "$output_manifest"

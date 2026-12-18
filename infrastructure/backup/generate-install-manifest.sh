#!/usr/bin/env bash
#
# Generate the non-secret checksum manifest used to install the independent
# backup artifact. Run this against an independently verified release checkout,
# never against a mutable production symlink.
#
# Usage:
#   generate-install-manifest.sh RELEASE_ROOT OUTPUT_MANIFEST
#
set -euo pipefail

if [ "$#" -ne 2 ]; then
  printf 'usage: %s RELEASE_ROOT OUTPUT_MANIFEST\n' "$0" >&2
  exit 1
fi

release_root=$1
output_manifest=$2

test -d "$release_root"
mkdir -p "$(dirname "$output_manifest")"

paths=(
  infrastructure/backup/backup.sh
  infrastructure/backup/monitor-backup.sh
  infrastructure/backup/request-r2-upload.sh
  infrastructure/backup/lib/common.sh
  infrastructure/backup/truevine-backup.service
  infrastructure/backup/truevine-backup.timer
  infrastructure/backup/truevine-backup-freshness.service
  infrastructure/backup/truevine-backup-freshness.timer
)

for path in "${paths[@]}"; do
  test -f "$release_root/$path" || {
    printf 'missing reviewed backup artifact: %s\n' "$path" >&2
    exit 1
  }
done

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

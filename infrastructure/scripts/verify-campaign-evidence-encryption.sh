#!/usr/bin/env bash
#
# Verify an encrypted Campaigns evidence archive with owner-held age identity.
#
# The identity is read by age and is never printed or copied. The decrypted
# archive and extracted evidence stay in mode-0700 temporary storage and are
# removed on every exit path.
#
# Usage:
#   verify-campaign-evidence-encryption.sh ENCRYPTED_ARCHIVE AGE_IDENTITY [CHECKSUM_FILE]
#
set -euo pipefail

if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  printf 'usage: %s ENCRYPTED_ARCHIVE AGE_IDENTITY [CHECKSUM_FILE]\n' "$0" >&2
  exit 1
fi

archive=$1
identity=$2
checksum_file=${3:-}
[ -f "$archive" ] || { printf 'encrypted archive does not exist\n' >&2; exit 2; }
[ -f "$identity" ] || { printf 'age identity does not exist\n' >&2; exit 2; }

if [ -n "$checksum_file" ]; then
  [ -f "$checksum_file" ] || { printf 'checksum file does not exist\n' >&2; exit 2; }
  expected=$(awk 'NR == 1 { print $1; exit }' "$checksum_file")
  [[ "$expected" =~ ^[0-9a-fA-F]{64}$ ]] || {
    printf 'checksum file does not contain one SHA-256 value\n' >&2
    exit 2
  }
  actual=$(sha256sum "$archive" | awk '{ print $1 }')
  [ "$actual" = "${expected,,}" ] || {
    printf 'encrypted archive checksum mismatch\n' >&2
    exit 6
  }
fi

work=$(mktemp -d)
chmod 700 "$work"
cleanup() {
  rm -rf "$work"
}
trap cleanup EXIT

decrypted="$work/evidence.tar.gz"
contents="$work/contents"
mkdir "$contents"
if ! age --decrypt -i "$identity" -o "$decrypted" "$archive" 2>/dev/null; then
  printf 'age decryption failed\n' >&2
  exit 6
fi

tar --list --file "$decrypted" >/dev/null
while IFS= read -r path; do
  case "$path" in
    ""|/*|../*|*/../*|./../*) printf 'unsafe archive path\n' >&2; exit 6 ;;
  esac
done < <(tar --list --file "$decrypted")

tar --extract --file "$decrypted" --directory "$contents" --no-same-owner --no-same-permissions
[ -f "$contents/evidence-manifest.json" ] || {
  printf 'evidence manifest is missing from decrypted archive\n' >&2
  exit 6
}
[ -f "$contents/SHA256SUMS" ] || {
  printf 'evidence checksum manifest is missing from decrypted archive\n' >&2
  exit 6
}
( cd "$contents" && sha256sum --strict --check SHA256SUMS >/dev/null )

node --input-type=module - "$contents" <<'NODE'
import { readFileSync } from 'node:fs';
const directory = process.argv[2];
const manifest = JSON.parse(readFileSync(`${directory}/evidence-manifest.json`, 'utf8'));
if (manifest.synthetic !== true) throw new Error('evidence is not synthetic');
const assertions = manifest.safetyAssertions;
if (assertions?.callPlacementRequests !== 0 || assertions?.chargeRequests !== 0) {
  throw new Error('evidence records a provider call or charge');
}
if (!/^[0-9a-f]{40}$/i.test(manifest.releaseSha ?? '')) {
  throw new Error('evidence release SHA is missing or invalid');
}
NODE

if find "$contents" -type f \( -name '*.age' -o -name '*.key' -o -name '*identity*' \) -print -quit | grep -q .; then
  printf 'decrypted evidence contains an unexpected key or ciphertext file\n' >&2
  exit 6
fi

printf 'PASS encrypted Campaigns evidence decrypted and SHA-256 integrity verified\n'

#!/usr/bin/env bash
#
# Read-only recovery-host capacity calculation.
#
# The supplied sizes are sanitized metadata from the selected manifest and
# recovery evidence. No database, object store or provider is contacted.
#
# Usage:
#   measure-host-capacity.sh --path PATH --database-bytes N --dump-bytes N \
#     --cipher-bytes N --config-bytes N [--json]
#
set -euo pipefail

PATH_TO_CHECK=""
DATABASE_BYTES=""
DUMP_BYTES=""
CIPHER_BYTES=""
CONFIG_BYTES=""
JSON=0

usage() {
  printf 'usage: %s --path PATH --database-bytes N --dump-bytes N --cipher-bytes N --config-bytes N [--json]\n' "$0" >&2
  exit 1
}

die() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --path|--database-bytes|--dump-bytes|--cipher-bytes|--config-bytes)
      [ "$#" -ge 2 ] || usage
      case "$1" in
        --path) PATH_TO_CHECK=$2 ;;
        --database-bytes) DATABASE_BYTES=$2 ;;
        --dump-bytes) DUMP_BYTES=$2 ;;
        --cipher-bytes) CIPHER_BYTES=$2 ;;
        --config-bytes) CONFIG_BYTES=$2 ;;
      esac
      shift
      ;;
    --json) JSON=1 ;;
    --help|-h) usage ;;
    *) usage ;;
  esac
  shift
done

[ -d "$PATH_TO_CHECK" ] || die "--path must be an existing directory"
for value in "$DATABASE_BYTES" "$DUMP_BYTES" "$CIPHER_BYTES" "$CONFIG_BYTES"; do
  [[ "$value" =~ ^[1-9][0-9]*$ ]] || die "all evidence sizes must be positive integers"
done

available=$(df -PB1 --output=avail "$PATH_TO_CHECK" | tail -n 1 | tr -d '[:space:]')
inodes=$(df -Pi --output=iavail "$PATH_TO_CHECK" | tail -n 1 | tr -d '[:space:]')
memory=$(free -b | awk '/^Mem:/ {print $7}')
cpus=$(nproc)
[[ "$available" =~ ^[0-9]+$ && "$inodes" =~ ^[0-9]+$ && "$memory" =~ ^[0-9]+$ ]] \
  || die "could not read host capacity"

# Peak recovery working set:
#   database data + dump ciphertext/plaintext + config ciphertext/plaintext.
# Four times that evidence and a 20 GiB floor retain space for PostgreSQL
# metadata/WAL, the pinned image and future small growth. This is a capacity
# gate, not an RTO/RPO target.
working_set=$((DATABASE_BYTES + (DUMP_BYTES * 2) + (CONFIG_BYTES * 2) + CIPHER_BYTES))
scaled=$((working_set * 4))
floor=$((20 * 1024 * 1024 * 1024))
required_free=$(( scaled > floor ? scaled : floor ))
minimum_memory=$((2 * 1024 * 1024 * 1024))
pass=1
[ "$available" -ge "$required_free" ] || pass=0
[ "$inodes" -ge 250000 ] || pass=0
[ "$memory" -ge "$minimum_memory" ] || pass=0
[ "$cpus" -ge 1 ] || pass=0

if [ "$JSON" = 1 ]; then
  printf '{"available_bytes":%s,"available_inodes":%s,"available_memory_bytes":%s,"cpu_count":%s,"working_set_bytes":%s,"required_free_bytes":%s,"minimum_memory_bytes":%s,"result":"%s"}\n' \
    "$available" "$inodes" "$memory" "$cpus" "$working_set" "$required_free" \
    "$minimum_memory" "$([ "$pass" = 1 ] && printf PASS || printf BLOCKED)"
else
  printf 'CAPACITY role=recovery available_bytes=%s available_inodes=%s available_memory_bytes=%s cpu_count=%s working_set_bytes=%s required_free_bytes=%s result=%s\n' \
    "$available" "$inodes" "$memory" "$cpus" "$working_set" "$required_free" \
    "$([ "$pass" = 1 ] && printf PASS || printf BLOCKED)"
fi
[ "$pass" = 1 ]

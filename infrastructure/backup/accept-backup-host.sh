#!/usr/bin/env bash
#
# Read-only acceptance checks for a dedicated signer or recovery host.
#
# This script does not contact R2, PostgreSQL, the signer, or any provider. It
# never starts a backup, restore, timer or container and never prints secrets.
#
set -euo pipefail

ROLE=""
JSON=0

usage() {
  printf 'usage: %s --role signer|recovery [--json]\n' "$0" >&2
  exit 1
}

die() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --role)
      [ "$#" -ge 2 ] || usage
      ROLE=$2
      shift
      ;;
    --json) JSON=1 ;;
    --help|-h) usage ;;
    *) usage ;;
  esac
  shift
done
case "$ROLE" in signer|recovery) ;; *) die "--role is required" ;; esac
[ "$(uname -s)" = Linux ] || die "acceptance is Linux-only"

case "$(uname -m)" in
  x86_64) ARCH=amd64 ;;
  aarch64) ARCH=arm64 ;;
  *) die "architecture is not AMD64 or ARM64" ;;
esac

check_mode() {
  local path=$1
  local mode
  [ -f "$path" ] || die "missing file: $path"
  mode=$(stat -c '%a' "$path")
  [ "$(( 8#$mode & 8#077 ))" -eq 0 ] || die "file is group/world readable: $path"
}

check_root_file() {
  local path=$1
  local mode owner group
  [ -f "$path" ] || die "missing file: $path"
  owner=$(stat -c '%U' "$path")
  group=$(stat -c '%G' "$path")
  mode=$(stat -c '%a' "$path")
  [ "$owner" = root ] || die "file is not root-owned: $path"
  [ "$group" = root ] || die "file group is not root: $path"
  [ "$(( 8#$mode & 8#022 ))" -eq 0 ] || die "file is writable by group/other: $path"
}

check_role_user() {
  local user=$1
  local expected_shell=$2
  local record
  record=$(getent passwd "$user") || die "missing account: $user"
  [ "$(printf '%s' "$record" | cut -d: -f7)" = "$expected_shell" ] \
    || die "unexpected shell for $user"
  id -nG "$user" >/dev/null || die "could not inspect groups for $user"
}

check_ssh_hardening() {
  local effective
  effective=$(sshd -T -C "user=$1,addr=127.0.0.1,host=localhost" 2>/dev/null) \
    || die "sshd configuration is invalid"
  for required in \
    'passwordauthentication no' \
    'kbdinteractiveauthentication no' \
    'permitrootlogin no' \
    'x11forwarding no' \
    'allowtcpforwarding no' \
    'allowagentforwarding no' \
    'permittunnel no'; do
    printf '%s\n' "$effective" | grep -Fxq "$required" \
      || die "SSH hardening missing: $required"
  done
}

check_firewall() {
  local status
  status=$(ufw status verbose 2>/dev/null) || die "ufw status failed"
  printf '%s\n' "$status" | grep -Fxq 'Status: active' \
    || die "firewall is not active"
  printf '%s\n' "$status" | grep -Fq 'Default: deny (incoming)' \
    || die "firewall default incoming policy is not deny"
  if printf '%s\n' "$status" | grep -Eq '^[[:space:]]*22/tcp([[:space:]]+\(v6\))?[[:space:]]+ALLOW[[:space:]]+IN[[:space:]]+(Anywhere|Anywhere \(v6\))'; then
    die "firewall contains a broad SSH allow rule"
  fi
}

check_common() {
  check_ssh_hardening "$1"
  check_firewall
  command -v /usr/bin/node >/dev/null || die "Node runtime is missing"
  if [ "$JSON" = 0 ]; then
    printf '%s\n' "architecture=$ARCH" "ssh=restricted" "firewall=default-deny"
  fi
}

if [ "$ROLE" = signer ]; then
  check_role_user truevine-backup-signer /bin/sh
  check_common truevine-backup-signer
  check_root_file /opt/truevine-backup/mint-r2-upload.mjs
  check_root_file /etc/truevine/backup-signer-authorized_keys
  grep -Eq '^restrict,from="[^"]+",command="/usr/bin/node /opt/truevine-backup/mint-r2-upload.mjs /etc/truevine/r2-signer.json" (ssh-ed25519|ecdsa-sha2-nistp256)[[:space:]][A-Za-z0-9+/]+={0,3}([[:space:]].*)?$' \
    /etc/truevine/backup-signer-authorized_keys \
    || die "signer authorized key is not restricted to the mint command"
  check_mode /etc/truevine/r2-signer.json
  if ! node - /etc/truevine/r2-signer.json <<'NODE'
import { readFileSync } from 'node:fs';
const value = JSON.parse(readFileSync(process.argv[2], 'utf8'));
if (
  value.bucket !== 'truevinevoice-prod-backups' ||
  value.endpoint !==
    'https://12c61e809c4756b387f2639f0e84fbcf.r2.cloudflarestorage.com' ||
  value.keyPrefix !== 'prod/postgres' ||
  value.configPrefix !== 'prod/config'
) {
  process.exit(1);
}
NODE
  then
    die "signer config does not match the approved non-secret contract"
  fi
  if [ "$JSON" = 1 ]; then
    printf '{"role":"signer","architecture":"%s","connectivity":"not-tested"}\n' "$ARCH"
  else
    printf 'PASS role=signer architecture=%s connectivity=not-tested credentials=not-printed\n' "$ARCH"
  fi
else
  check_role_user truevine-recovery /usr/sbin/nologin
  check_common truevine-recovery
  check_mode /etc/truevine/recovery.agekey
  check_mode /etc/truevine/recovery-aws.credentials
  if id -nG truevine-recovery | tr ' ' '\n' | grep -Fxq docker; then
    die "recovery service account must not be in the root-equivalent docker group"
  fi
  recovery_env_owner=$(stat -c '%U' /etc/truevine/recovery.env)
  recovery_env_group=$(stat -c '%G' /etc/truevine/recovery.env)
  recovery_env_mode=$(stat -c '%a' /etc/truevine/recovery.env)
  [ "$recovery_env_owner" = root ] || die "recovery.env is not root-owned"
  [ "$recovery_env_group" = truevine-recovery ] || die "recovery.env has the wrong group"
  [ "$(( 8#$recovery_env_mode & 8#027 ))" -eq 0 ] \
    || die "recovery.env is too broadly readable or writable"
  for unit in truevine-backup-verify.service truevine-backup-verify.timer; do
    check_root_file "/etc/systemd/system/$unit"
  done
  command -v /usr/bin/age >/dev/null || die "age is missing"
  command -v /usr/bin/aws >/dev/null || die "AWS CLI is missing"
  command -v /usr/bin/pg_restore >/dev/null || die "PostgreSQL restore client is missing"
  command -v /usr/bin/docker >/dev/null || die "Docker client is missing"
  /usr/bin/aws --version 2>&1 | grep -q '^aws-cli/2\.' \
    || die "AWS CLI v2 is required"
  AWS_CONFIG_FILE=/dev/null AWS_EC2_METADATA_DISABLED=true \
    /usr/bin/aws s3api put-object --generate-cli-skeleton input 2>/dev/null |
    grep -Fq '"IfNoneMatch"' \
    || die "AWS CLI lacks conditional PutObject support"
  if [ "$JSON" = 1 ]; then
    printf '{"role":"recovery","architecture":"%s","connectivity":"not-tested"}\n' "$ARCH"
  else
    printf 'PASS role=recovery architecture=%s connectivity=not-tested credentials=not-printed\n' "$ARCH"
  fi
fi

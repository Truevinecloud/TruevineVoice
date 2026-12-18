#!/usr/bin/env bash
#
# Install the production-side SSH client boundary used by request-r2-upload.sh.
# This runs on production only after the signer host, host fingerprint and
# owner-approved key custody are recorded.
#
# No network connection is made and no command is sent to the signer.
#
set -euo pipefail

SIGNER_HOST=""
PRIVATE_KEY=""
KNOWN_HOSTS=""
APPROVAL_FILE=""
APPLY=0

usage() {
  cat >&2 <<'EOF'
usage: install-signer-ssh-client.sh --signer-host HOST
  --private-key PRIVATE_KEY --known-hosts KNOWN_HOSTS
  --approval-file APPROVAL_JSON [--apply]
EOF
  exit 1
}

die() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --signer-host|--private-key|--known-hosts|--approval-file)
      [ "$#" -ge 2 ] || usage
      case "$1" in
        --signer-host) SIGNER_HOST=$2 ;;
        --private-key) PRIVATE_KEY=$2 ;;
        --known-hosts) KNOWN_HOSTS=$2 ;;
        --approval-file) APPROVAL_FILE=$2 ;;
      esac
      shift
      ;;
    --apply) APPLY=1 ;;
    --help|-h) usage ;;
    *) usage ;;
  esac
  shift
done

[[ "$SIGNER_HOST" =~ ^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$ ]] \
  || die "--signer-host must be a DNS name or IPv4 address"
[ -f "$PRIVATE_KEY" ] || die "private key file does not exist"
[ -f "$KNOWN_HOSTS" ] || die "known_hosts file does not exist"
[ -f "$APPROVAL_FILE" ] || die "approval file does not exist"

private_file() {
  local mode
  mode=$(stat -c '%a' "$1")
  [ "$(( 8#$mode & 8#077 ))" -eq 0 ] \
    || die "private key input is readable by group or other"
}
private_file "$PRIVATE_KEY"
ssh-keygen -y -f "$PRIVATE_KEY" >/dev/null 2>&1 \
  || die "private key is not an unencrypted usable SSH key"
ssh-keygen -F "$SIGNER_HOST" -f "$KNOWN_HOSTS" >/dev/null 2>&1 \
  || die "known_hosts does not contain the exact signer host"

if [ "$APPLY" = 1 ]; then
  [ "$(uname -s)" = Linux ] || die "SSH client installation is Linux-only"
  [ "$(id -u)" = 0 ] || die "--apply must run as root"
  getent passwd truevine-backup >/dev/null \
    || die "production backup OS account is missing"
  if ! node - "$APPROVAL_FILE" "$SIGNER_HOST" <<'NODE'
import { readFileSync } from 'node:fs';

const [path, host] = process.argv.slice(2);
let approval;
try {
  approval = JSON.parse(readFileSync(path, 'utf8'));
} catch {
  process.exit(1);
}
const expires = Date.parse(approval.expiresAt ?? '');
if (
  approval.version !== 1 ||
  approval.action !== 'install-signer-ssh-client' ||
  approval.signerHost !== host ||
  approval.productionHostIsNotSigner !== true ||
  typeof approval.approvalReference !== 'string' ||
  !/^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(approval.approvalReference) ||
  !Number.isFinite(expires) ||
  expires <= Date.now()
) {
  process.exit(1);
}
NODE
  then
    die "approval file is invalid, expired or not bound to the signer host"
  fi
fi

if [ "$APPLY" = 0 ]; then
  printf 'PLAN signer_host=%s\n' "$SIGNER_HOST"
  printf '%s\n' \
    '  no network connection will be made' \
    '  install a pinned-host SSH config and production-only private key' \
    '  install the credential_process AWS profile without a parent R2 credential'
  exit 0
fi

install -d -o root -g truevine-backup -m 0750 /etc/truevine
install -o truevine-backup -g truevine-backup -m 0600 \
  "$PRIVATE_KEY" /etc/truevine/backup-signer-key
install -o root -g truevine-backup -m 0640 \
  "$KNOWN_HOSTS" /etc/truevine/backup-signer-known_hosts
temporary_config=$(mktemp)
temporary_aws=$(mktemp)
trap 'rm -f "$temporary_config" "$temporary_aws"' EXIT
cat > "$temporary_config" <<EOF
Host truevine-backup-signer
    HostName $SIGNER_HOST
    User truevine-backup-signer
    IdentityFile /etc/truevine/backup-signer-key
    UserKnownHostsFile /etc/truevine/backup-signer-known_hosts
    StrictHostKeyChecking yes
    BatchMode yes
    IdentitiesOnly yes
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    ConnectTimeout 10
    LogLevel ERROR
EOF
install -o root -g truevine-backup -m 0640 \
  "$temporary_config" /etc/truevine/backup-signer-ssh.conf
cat > "$temporary_aws" <<'EOF'
[profile truevine-upload]
region = auto
credential_process = /usr/bin/bash /opt/truevine-backup/current/infrastructure/backup/request-r2-upload.sh
EOF
install -o root -g truevine-backup -m 0640 \
  "$temporary_aws" /etc/truevine/backup-aws.conf
ssh -G -F /etc/truevine/backup-signer-ssh.conf truevine-backup-signer >/dev/null \
  || die "installed SSH configuration did not validate"
printf 'PASS signer_ssh_client=installed connectivity=not-tested\n'

#!/usr/bin/env bash
#
# Prepare a dedicated Linux signer or recovery host.
#
# The default mode is a plan. Mutating the host requires --apply and an
# owner-approved, non-secret approval file. This script never creates cloud
# resources, credentials, age identities or SSH private keys.
#
# Usage:
#   provision-host.sh --role signer|recovery \
#     --ssh-allow-from CIDR [--ssh-allow-from CIDR ...] \
#     [--approval-file PRIVATE_APPROVAL_JSON] [--apply]
#
set -euo pipefail

ROLE=""
APPLY=0
APPROVAL_FILE=""
SSH_ALLOW_FROM=()

usage() {
  sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

die() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --role)
      [ "$#" -ge 2 ] || usage
      ROLE=$2
      shift
      ;;
    --ssh-allow-from)
      [ "$#" -ge 2 ] || usage
      SSH_ALLOW_FROM+=("$2")
      shift
      ;;
    --approval-file)
      [ "$#" -ge 2 ] || usage
      APPROVAL_FILE=$2
      shift
      ;;
    --apply)
      APPLY=1
      ;;
    --help|-h)
      usage
      ;;
    *)
      usage
      ;;
  esac
  shift
done

case "$ROLE" in
  signer|recovery) ;;
  *) die "--role must be signer or recovery" ;;
esac
[ "${#SSH_ALLOW_FROM[@]}" -gt 0 ] || die "at least one --ssh-allow-from CIDR is required"

validate_source() {
  local source=$1
  [[ "$source" != *[[:space:]]* ]] || return 1
  [[ "$source" != */0 ]] || return 1
  node - "$source" <<'NODE'
import { isIP } from 'node:net';

const value = process.argv[2];
const slash = value.lastIndexOf('/');
if (slash < 1 || slash === value.length - 1) process.exit(1);
const address = value.slice(0, slash);
const prefix = Number(value.slice(slash + 1));
const bits = isIP(address) === 6 ? 128 : isIP(address) === 4 ? 32 : 0;
if (!bits || !Number.isInteger(prefix) || prefix < 1 || prefix > bits) process.exit(1);
NODE
}

for source in "${SSH_ALLOW_FROM[@]}"; do
  validate_source "$source" || die "invalid or overly broad SSH source CIDR: $source"
done

if [ "$APPLY" = 1 ]; then
  [ -n "$APPROVAL_FILE" ] || die "--apply requires --approval-file"
  [ -f "$APPROVAL_FILE" ] || die "approval file does not exist"
  if ! node - "$APPROVAL_FILE" "$ROLE" <<'NODE'
import { readFileSync } from 'node:fs';

const [path, role] = process.argv.slice(2);
let approval;
try {
  approval = JSON.parse(readFileSync(path, 'utf8'));
} catch {
  process.exit(1);
}
const expires = Date.parse(approval.expiresAt ?? '');
const reference = approval.approvalReference;
if (
  approval.version !== 1 ||
  approval.action !== 'provision-backup-host' ||
  approval.role !== role ||
  approval.independentFromProduction !== true ||
  approval.separateFromOtherBackupRole !== true ||
  typeof approval.hostAlias !== 'string' ||
  !/^[a-z0-9][a-z0-9.-]{1,62}$/i.test(approval.hostAlias) ||
  typeof reference !== 'string' ||
  !/^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(reference) ||
  !Number.isFinite(expires) ||
  expires <= Date.now()
) {
  process.exit(1);
}
NODE
  then
    die "approval file is invalid, expired or does not confirm host independence"
  fi
fi

if [ "$APPLY" = 0 ]; then
  printf 'PLAN role=%s architecture=amd64|arm64 ssh_sources=%s\n' \
    "$ROLE" "${#SSH_ALLOW_FROM[@]}"
  printf '%s\n' \
    '  no host changes will be made (pass --apply with the private approval file to execute)' \
    '  install base packages: ca-certificates openssh-server ufw unattended-upgrades' \
    '  disable password/root SSH and enable default-deny incoming firewall' \
    '  apply kernel/network hardening and unattended security-update timers'
  if [ "$ROLE" = signer ]; then
    printf '%s\n' \
      '  require the owner-approved Node runtime; install no R2 credential or SSH private key'
  else
    printf '%s\n' \
      '  install age, PostgreSQL 18 client and Docker; require the separately approved AWS CLI v2'
  fi
  exit 0
fi

[ "$(uname -s)" = Linux ] || die "host provisioning is Linux-only"
[ "$(id -u)" = 0 ] || die "--apply must run as root"
case "$(uname -m)" in
  x86_64|aarch64) ;;
  *) die "only AMD64 (x86_64) and ARM64 (aarch64) are supported" ;;
esac

export DEBIAN_FRONTEND=noninteractive
apt-get update
base_packages=(
  ca-certificates
  openssh-server
  ufw
  unattended-upgrades
)
role_packages=()
if [ "$ROLE" = recovery ]; then
  role_packages=(age docker.io postgresql-client-18)
fi
apt-get install --no-install-recommends "${base_packages[@]}" "${role_packages[@]}"

SIGNER_USER=truevine-backup-signer
RECOVERY_USER=truevine-recovery
if [ "$ROLE" = signer ]; then
  role_user=$SIGNER_USER
  role_shell=/bin/sh
else
  role_user=$RECOVERY_USER
  role_shell=/usr/sbin/nologin
fi

if getent passwd "$role_user" >/dev/null; then
  current_shell=$(getent passwd "$role_user" | cut -d: -f7)
  [ "$current_shell" = "$role_shell" ] \
    || die "$role_user already exists with an unexpected shell"
else
  useradd --system --user-group --no-create-home --home-dir /var/empty \
    --shell "$role_shell" "$role_user"
fi
passwd --lock "$role_user" >/dev/null
install -d -o root -g root -m 0755 /var/empty

install -d -o root -g root -m 0755 /opt/truevine-backup
install -d -o root -g "$role_user" -m 0750 /etc/truevine
if [ "$ROLE" = recovery ]; then
  install -d -o "$RECOVERY_USER" -g "$RECOVERY_USER" -m 0700 /var/lib/truevine-backup
fi

cat > /etc/ssh/sshd_config.d/truevine-backup-hardening.conf <<'EOF'
# Managed by Truevine Voice infrastructure/backup/provision-host.sh.
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
X11Forwarding no
AllowTcpForwarding no
AllowAgentForwarding no
PermitTunnel no
MaxAuthTries 3
LoginGraceTime 20
ClientAliveInterval 300
ClientAliveCountMax 2
EOF
if [ "$ROLE" = signer ]; then
  cat >> /etc/ssh/sshd_config.d/truevine-backup-hardening.conf <<'EOF'
Match User truevine-backup-signer
    AuthorizedKeysFile /etc/truevine/backup-signer-authorized_keys
    DisableForwarding yes
    PermitTTY no
Match all
EOF
else
  cat >> /etc/ssh/sshd_config.d/truevine-backup-hardening.conf <<'EOF'
DenyUsers truevine-recovery
EOF
fi
sshd -t
systemctl reload ssh

cat > /etc/sysctl.d/99-truevine-backup-host.conf <<'EOF'
# Managed by Truevine Voice infrastructure/backup/provision-host.sh.
fs.suid_dumpable = 0
kernel.kptr_restrict = 2
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv6.conf.all.accept_redirects = 0
net.ipv6.conf.default.accept_redirects = 0
EOF
sysctl --system >/dev/null

# Remove only the two common broad SSH rules. Any other pre-existing broad
# rule causes acceptance to fail rather than being silently ignored.
ufw delete allow ssh >/dev/null 2>&1 || true
ufw delete allow 22/tcp >/dev/null 2>&1 || true
ufw default deny incoming
ufw default allow outgoing
for source in "${SSH_ALLOW_FROM[@]}"; do
  ufw allow from "$source" to any port 22 proto tcp comment 'truevine-backup-ssh'
done
ufw --force enable
if ufw status | grep -Eq '^[[:space:]]*(22/tcp|22/tcp \(v6\))[[:space:]]+ALLOW[[:space:]]+IN[[:space:]]+(Anywhere|Anywhere \(v6\))'; then
  die "firewall still contains a broad SSH allow rule"
fi

systemctl enable --now apt-daily.timer apt-daily-upgrade.timer
if [ "$ROLE" = recovery ]; then
  systemctl enable --now docker
fi

if [ "$ROLE" = signer ]; then
  command -v /usr/bin/node >/dev/null \
    || die "install the separately approved Node runtime before signer activation"
else
  for command_name in /usr/bin/node /usr/bin/age /usr/bin/aws /usr/bin/pg_restore /usr/bin/docker; do
    [ -x "$command_name" ] || die "required recovery command is missing: $command_name"
  done
  /usr/bin/aws --version 2>&1 | grep -q '^aws-cli/2\.' \
    || die "recovery host requires the approved AWS CLI v2"
fi

printf 'PASS role=%s architecture=%s host_hardening=installed firewall=enabled\n' \
  "$ROLE" "$(uname -m)"

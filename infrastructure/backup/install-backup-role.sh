#!/usr/bin/env bash
#
# Install reviewed backup tooling and private role material on an already
# provisioned signer or recovery host.
#
# The default mode is a plan. Mutating the host requires --apply and a private,
# owner-approved non-secret approval file. Secret values are read only from
# protected files named by path; they are never accepted as arguments or
# printed.
#
set -euo pipefail

ROLE=""
SOURCE=""
RELEASE_SHA=""
CHECKSUMS=""
APPROVAL_FILE=""
SIGNER_CONFIG=""
PUBLIC_KEY=""
SOURCE_CIDR=""
AGE_KEY=""
AWS_CREDENTIALS=""
APPLY=0

usage() {
  cat >&2 <<'EOF'
usage:
  install-backup-role.sh --role signer|recovery --source RELEASE_ROOT
    --release-sha SHA --checksums MANIFEST --approval-file APPROVAL_JSON
    [--signer-config PRIVATE_JSON --production-public-key PUBLIC_KEY
     --source-cidr CIDR] [--apply]

  recovery additionally requires:
    --age-key PRIVATE_AGE_KEY --aws-credentials PRIVATE_AWS_CREDENTIALS
EOF
  exit 1
}

die() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --role|--source|--release-sha|--checksums|--approval-file|
    --signer-config|--production-public-key|--source-cidr|--age-key|--aws-credentials)
      [ "$#" -ge 2 ] || usage
      case "$1" in
        --role) ROLE=$2 ;;
        --source) SOURCE=$2 ;;
        --release-sha) RELEASE_SHA=$2 ;;
        --checksums) CHECKSUMS=$2 ;;
        --approval-file) APPROVAL_FILE=$2 ;;
        --signer-config) SIGNER_CONFIG=$2 ;;
        --production-public-key) PUBLIC_KEY=$2 ;;
        --source-cidr) SOURCE_CIDR=$2 ;;
        --age-key) AGE_KEY=$2 ;;
        --aws-credentials) AWS_CREDENTIALS=$2 ;;
      esac
      shift
      ;;
    --apply) APPLY=1 ;;
    --help|-h) usage ;;
    *) usage ;;
  esac
  shift
done

case "$ROLE" in signer|recovery) ;; *) die "--role must be signer or recovery" ;; esac
[ -d "$SOURCE" ] || die "--source must be a release checkout"
[[ "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]] || die "--release-sha must be a 40-character SHA"
[ -f "$CHECKSUMS" ] || die "--checksums file does not exist"
[ -f "$APPROVAL_FILE" ] || die "--approval-file does not exist"

head_sha=$(git -C "$SOURCE" rev-parse HEAD 2>/dev/null) \
  || die "--source must be a Git checkout"
[ "$head_sha" = "$RELEASE_SHA" ] || die "source checkout is not pinned to --release-sha"
[ -z "$(git -C "$SOURCE" status --porcelain)" ] \
  || die "source checkout has uncommitted changes"

case "$ROLE" in
  signer)
    [ -f "$SOURCE/infrastructure/backup/mint-r2-upload.mjs" ] \
      || die "signer artifact is missing"
    [ -n "$SIGNER_CONFIG" ] || die "signer requires --signer-config"
    [ -n "$PUBLIC_KEY" ] || die "signer requires --production-public-key"
    [ -n "$SOURCE_CIDR" ] || die "signer requires --source-cidr"
    [ -f "$SIGNER_CONFIG" ] || die "signer config file does not exist"
    [ -f "$PUBLIC_KEY" ] || die "production public key file does not exist"
    ;;
  recovery)
    for path in \
      "$SOURCE/infrastructure/backup/restore.sh" \
      "$SOURCE/infrastructure/backup/lib/common.sh" \
      "$SOURCE/infrastructure/backup/truevine-backup-verify.service" \
      "$SOURCE/infrastructure/backup/truevine-backup-verify.timer" \
      "$SOURCE/infrastructure/scripts/restore-integrity.sql"; do
      [ -f "$path" ] || die "recovery artifact is missing: $path"
    done
    [ -f "$AGE_KEY" ] || die "age identity file does not exist"
    [ -f "$AWS_CREDENTIALS" ] || die "AWS credential file does not exist"
    ;;
esac

if [ "$ROLE" = signer ]; then
  [[ "$SOURCE_CIDR" != *[[:space:]]* && "$SOURCE_CIDR" != */0 ]] \
    || die "--source-cidr is invalid or overly broad"
  if ! node - "$SOURCE_CIDR" <<'NODE'
import { isIP } from 'node:net';

const value = process.argv[2];
const slash = value.lastIndexOf('/');
if (slash < 1 || slash === value.length - 1) process.exit(1);
const address = value.slice(0, slash);
const prefix = Number(value.slice(slash + 1));
const bits = isIP(address) === 6 ? 128 : isIP(address) === 4 ? 32 : 0;
if (!bits || !Number.isInteger(prefix) || prefix < 1 || prefix > bits) process.exit(1);
NODE
  then
    die "--source-cidr is not a valid IPv4/IPv6 CIDR"
  fi
fi

if [ "$APPLY" = 1 ]; then
  [ "$(uname -s)" = Linux ] || die "role installation is Linux-only"
  [ "$(id -u)" = 0 ] || die "--apply must run as root"
  if ! node - "$APPROVAL_FILE" "$ROLE" "$RELEASE_SHA" <<'NODE'
import { readFileSync } from 'node:fs';

const [path, role, sha] = process.argv.slice(2);
let approval;
try {
  approval = JSON.parse(readFileSync(path, 'utf8'));
} catch {
  process.exit(1);
}
const expires = Date.parse(approval.expiresAt ?? '');
if (
  approval.version !== 1 ||
  approval.action !== 'install-backup-role' ||
  approval.role !== role ||
  approval.releaseSha !== sha ||
  approval.independentFromProduction !== true ||
  approval.separateFromOtherBackupRole !== true ||
  approval.credentialIncidentClosed !== true ||
  typeof approval.hostAlias !== 'string' ||
  !/^[a-z0-9][a-z0-9.-]{1,62}$/i.test(approval.hostAlias) ||
  typeof approval.approvalReference !== 'string' ||
  !/^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(approval.approvalReference) ||
  !Number.isFinite(expires) ||
  expires <= Date.now()
) {
  process.exit(1);
}
NODE
  then
    die "approval file is invalid, expired or not bound to this release"
  fi
fi

if [ "$APPLY" = 0 ]; then
  printf 'PLAN role=%s release=%s\n' "$ROLE" "$RELEASE_SHA"
  printf '%s\n' \
    '  verify the clean release checkout against the supplied checksum manifest' \
    '  install root-owned reviewed tooling without enabling or starting backup timers' \
    '  install private role material with restrictive ownership and permissions' \
    '  no credential value will be printed or accepted as a command argument'
  exit 0
fi

private_file() {
  local path=$1
  [ -f "$path" ] || die "private file does not exist"
  [ "$(stat -c '%a' "$path")" ] || die "could not inspect private file"
  local mode
  mode=$(stat -c '%a' "$path")
  [ "$(( 8#$mode & 8#077 ))" -eq 0 ] \
    || die "private input is readable by group or other"
}

verify_manifest() {
  (
    cd "$SOURCE"
    sha256sum --strict --check "$CHECKSUMS" >/dev/null
  ) || die "release checksum manifest did not verify"
}

verify_manifest
install -d -o root -g root -m 0755 /opt/truevine-backup
release_dir=""
release_created=0
temporary_env=""
cleanup_release() {
  local status=$?
  if [ -n "$temporary_env" ]; then
    rm -f -- "$temporary_env" || true
  fi
  if [ "$release_created" = 1 ]; then
    rm -rf -- "$release_dir" || true
  fi
  return "$status"
}
trap cleanup_release EXIT

if [ "$ROLE" = signer ]; then
  private_file "$SIGNER_CONFIG"
  ssh-keygen -lf "$PUBLIC_KEY" >/dev/null 2>&1 \
    || die "production public key is not a valid SSH public key"
  key_line=$(awk 'NF >= 2 {print; exit}' "$PUBLIC_KEY")
  [[ "$key_line" =~ ^(ssh-ed25519|ecdsa-sha2-nistp256)[[:space:]][A-Za-z0-9+/]+={0,3}([[:space:]][^[:space:]]+)?$ ]] \
    || die "production public key must be a single plain SSH public-key line"
  if ! node - "$SIGNER_CONFIG" <<'NODE'
import { readFileSync } from 'node:fs';

const value = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const approvedEndpoint =
  'https://12c61e809c4756b387f2639f0e84fbcf.r2.cloudflarestorage.com';
if (
  !/^[0-9a-f]{32}$/.test(value.accountId ?? '') ||
  typeof value.accessKeyId !== 'string' ||
  typeof value.secretAccessKey !== 'string' ||
  value.accessKeyId.startsWith('<') ||
  value.secretAccessKey.startsWith('<') ||
  value.bucket !== 'truevinevoice-prod-backups' ||
  value.endpoint !== approvedEndpoint ||
  value.keyPrefix !== 'prod/postgres' ||
  value.configPrefix !== 'prod/config'
) {
  process.exit(1);
}
NODE
  then
    die "signer config does not match the approved bucket and endpoint contract"
  fi
  install -d -o root -g root -m 0755 /etc/truevine
  install -o root -g root -m 0644 \
    "$SOURCE/infrastructure/backup/mint-r2-upload.mjs" \
    /opt/truevine-backup/mint-r2-upload.mjs
  install -o truevine-backup-signer -g truevine-backup-signer -m 0600 \
    "$SIGNER_CONFIG" /etc/truevine/r2-signer.json
  install -d -o root -g root -m 0755 /etc/truevine
  [ -n "$key_line" ] || die "production public key is empty"
  install -o root -g root -m 0644 /dev/null /etc/truevine/backup-signer-authorized_keys
  printf 'restrict,from="%s",command="/usr/bin/node /opt/truevine-backup/mint-r2-upload.mjs /etc/truevine/r2-signer.json" %s\n' \
    "$SOURCE_CIDR" "$key_line" > /etc/truevine/backup-signer-authorized_keys
  chmod 0644 /etc/truevine/backup-signer-authorized_keys
  chown root:root /etc/truevine/backup-signer-authorized_keys
  sshd -t
  systemctl reload ssh
  release_created=0
  printf 'PASS role=signer release=%s timers=not-enabled\n' "$RELEASE_SHA"
else
  release_dir="/opt/truevine-backup/releases/$RELEASE_SHA"
  if [ -e "$release_dir" ] || [ -L "$release_dir" ]; then
    die "release path already exists; refusing overwrite"
  fi
  install -d -o root -g root -m 0755 "$release_dir/infrastructure/backup/lib" \
    "$release_dir/infrastructure/scripts"
  release_created=1
  private_file "$AGE_KEY"
  private_file "$AWS_CREDENTIALS"
  grep -q '^AGE-SECRET-KEY-1[0-9A-Z-]\+$' "$AGE_KEY" \
    || die "age identity file does not contain a native secret key"
  grep -q '^\[truevine-recovery\]$' "$AWS_CREDENTIALS" \
    || die "AWS credential file lacks the truevine-recovery profile"
  grep -q '^aws_access_key_id[[:space:]]*=' "$AWS_CREDENTIALS" \
    || die "AWS credential file lacks an access key"
  grep -q '^aws_secret_access_key[[:space:]]*=' "$AWS_CREDENTIALS" \
    || die "AWS credential file lacks a secret key"
  install -o root -g root -m 0755 \
    "$SOURCE/infrastructure/backup/restore.sh" \
    "$release_dir/infrastructure/backup/restore.sh"
  install -o root -g root -m 0644 \
    "$SOURCE/infrastructure/backup/lib/common.sh" \
    "$release_dir/infrastructure/backup/lib/common.sh"
  install -o root -g root -m 0644 \
    "$SOURCE/infrastructure/scripts/restore-integrity.sql" \
    "$release_dir/infrastructure/scripts/restore-integrity.sql"
  install -o root -g root -m 0644 \
    "$SOURCE/infrastructure/backup/truevine-backup-verify.service" \
    "$release_dir/infrastructure/backup/truevine-backup-verify.service"
  install -o root -g root -m 0644 \
    "$SOURCE/infrastructure/backup/truevine-backup-verify.timer" \
    "$release_dir/infrastructure/backup/truevine-backup-verify.timer"
  install -o truevine-recovery -g truevine-recovery -m 0600 \
    "$AGE_KEY" /etc/truevine/recovery.agekey
  install -o truevine-recovery -g truevine-recovery -m 0600 \
    "$AWS_CREDENTIALS" /etc/truevine/recovery-aws.credentials
  temporary_env=$(mktemp)
  cat > "$temporary_env" <<'EOF'
BACKUP_STORE=s3
BACKUP_BUCKET=truevinevoice-prod-backups
BACKUP_S3_ENDPOINT=https://12c61e809c4756b387f2639f0e84fbcf.r2.cloudflarestorage.com
BACKUP_KEY_PREFIX=prod/postgres
BACKUP_CONFIG_PREFIX=prod/config
BACKUP_PG_DB=truevine_voice
BACKUP_PG_BIN_DIR=/usr/lib/postgresql/18/bin
BACKUP_KEYFILE=/etc/truevine/recovery.agekey
AWS_SHARED_CREDENTIALS_FILE=/etc/truevine/recovery-aws.credentials
AWS_PROFILE=truevine-recovery
AWS_REGION=auto
BACKUP_VERIFY_MAX_AGE_HOURS=48
EOF
  install -o root -g truevine-recovery -m 0640 \
    "$temporary_env" /etc/truevine/recovery.env
  for unit in truevine-backup-verify.service truevine-backup-verify.timer; do
    install -o root -g root -m 0644 \
      "$release_dir/infrastructure/backup/$unit" "/etc/systemd/system/$unit"
  done
  [ ! -e /opt/truevine-backup/current.pending ] \
    && [ ! -L /opt/truevine-backup/current.pending ] \
    || die "current.pending already exists; refusing concurrent installation"
  ln -s "$release_dir" /opt/truevine-backup/current.pending
  mv -Tf /opt/truevine-backup/current.pending /opt/truevine-backup/current
  release_created=0
  systemctl daemon-reload
  printf 'PASS role=recovery release=%s timers=not-enabled\n' "$RELEASE_SHA"
fi

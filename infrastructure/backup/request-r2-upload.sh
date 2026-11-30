#!/usr/bin/env bash
set -euo pipefail
[[ "${BACKUP_UPLOAD_TIMESTAMP:-}" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || exit 2
exec /usr/bin/ssh -F /etc/truevine/backup-signer-ssh.conf truevine-backup-signer "$BACKUP_UPLOAD_TIMESTAMP"

#!/usr/bin/env bash
set -euo pipefail

node - "${BACKUP_STATUS_FILE:-/var/lib/truevine-backup/status.json}" "${BACKUP_MAX_AGE_HOURS:-30}" <<'JS'
const fs = require('node:fs');
const [path, maxAge] = process.argv.slice(2);
try {
  if (!/^[1-9][0-9]{0,3}$/.test(maxAge)) throw new Error();
  const { timestamp, state, exit_code, dump_bytes, cipher_bytes } =
    JSON.parse(fs.readFileSync(path, 'utf8'));
  const match = typeof timestamp === 'string' &&
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(timestamp);
  if (!match || state !== 'ok' || exit_code !== 0 ||
      ![dump_bytes, cipher_bytes].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new Error();
  }
  const [, year, month, day, hour, minute, second] = match;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
  const time = new Date(iso);
  const age = Date.now() - time.getTime();
  if (time.toISOString() !== iso || age < 0 || age > Number(maxAge) * 3_600_000) {
    throw new Error();
  }
  console.log(`PASS: backup state=ok timestamp=${timestamp}`);
} catch {
  console.error('FAIL: backup status is missing, unsuccessful, malformed, stale or future-dated');
  process.exitCode = 1;
}
JS

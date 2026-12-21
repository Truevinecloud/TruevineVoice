import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const APPROVED_LOCK_RULES = [
  {
    id: 'postgres-upload-window',
    enabled: true,
    prefix: 'prod/postgres/',
    condition: { type: 'Age', maxAgeSeconds: 172800 },
  },
  {
    id: 'config-upload-window',
    enabled: true,
    prefix: 'prod/config/',
    condition: { type: 'Age', maxAgeSeconds: 172800 },
  },
];

export function validateLockReadback(readback) {
  if (!readback || !Array.isArray(readback.rules)) {
    throw new Error('R2 lock readback must contain a rules array');
  }
  if (JSON.stringify(readback.rules) !== JSON.stringify(APPROVED_LOCK_RULES)) {
    throw new Error(
      'R2 lock readback does not exactly match the approved two-day PostgreSQL/config policy',
    );
  }
}

function main() {
  const path = process.argv[2];
  if (!path) throw new Error('usage: verify-r2-lock-readback.mjs READBACK_JSON');
  const readback = JSON.parse(readFileSync(path, 'utf8'));
  validateLockReadback(readback);
  process.stdout.write(
    'PASS R2 lock readback matches prod/postgres and prod/config maxAgeSeconds=172800\n',
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}

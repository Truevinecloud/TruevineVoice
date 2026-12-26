import test from 'node:test';
import assert from 'node:assert/strict';
import { migrationNamesFromTreePaths, pendingMigrations } from './campaign-baseline-rehearsal.lib.mjs';

test('migrationNamesFromTreePaths discovers only migration.sql dirs and ignores metadata', () => {
  const names = migrationNamesFromTreePaths([
    'packages/database/prisma/migrations/20260101000000_init/migration.sql',
    'packages/database/prisma/migrations/20260102000000_second/migration.sql',
    'packages/database/prisma/migrations/README.md',
    'packages/database/prisma/migrations/migration_lock.toml',
    'packages/database/prisma/migrations/20260102000000_second/notes.txt',
  ]);
  assert.deepEqual(names, ['20260101000000_init', '20260102000000_second']);
});

test('pendingMigrations returns only forward migrations not in baseline', () => {
  assert.deepEqual(
    pendingMigrations(['20260101000000_init'], ['20260101000000_init', '20260102000000_second']),
    ['20260102000000_second'],
  );
});


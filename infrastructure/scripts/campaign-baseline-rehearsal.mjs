import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { migrationNamesFromTreePaths, pendingMigrations } from './campaign-baseline-rehearsal.lib.mjs';

const BASELINE_SHA = process.env.BASELINE_SHA ?? '839541e1b3b46e0f2dbf18609fbd0956407e06f2';
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error('DATABASE_URL required');
const PSQL_URL = DATABASE_URL.replace(/\?schema=[^&]+(&|$)/, '').replace(/[?&]$/, '');
const outDir = path.resolve('.tmp/campaign-baseline-rehearsal');
mkdirSync(outDir, { recursive: true });

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}
function psql(sql) {
  return run('psql', [PSQL_URL, '-v', 'ON_ERROR_STOP=1', '-Atqc', sql]);
}
function psqlFile(file) {
  return run('psql', [PSQL_URL, '-v', 'ON_ERROR_STOP=1', '-f', file]);
}
function sha256(s) { return createHash('sha256').update(s).digest('hex'); }

function ensureRefAvailable(ref) {
  const attempts = [
    ['rev-parse', '--verify', `${ref}^{commit}`],
  ];
  for (const args of attempts) {
    try { run('git', args); return; } catch { /* try next */ }
  }
  try { run('git', ['fetch', '--no-tags', '--depth=1', 'origin', ref]); } catch { /* best effort */ }
  try { run('git', ['fetch', '--no-tags', 'origin', 'main']); } catch { /* best effort */ }
  try { run('git', ['fetch', '--no-tags', '--unshallow', 'origin']); } catch { /* best effort */ }
  run('git', ['rev-parse', '--verify', `${ref}^{commit}`]);
}

function listMigrations(ref) {
  // List migration directory names by presence of migration.sql at the exact ref.
  ensureRefAvailable(ref);
  const out = run('git', ['ls-tree', '-r', '--name-only', ref, '--', 'packages/database/prisma/migrations']).trim();
  let names = migrationNamesFromTreePaths(out.split('\n'));
  if (names.length === 0) {
    // Fallback for checkouts where tree objects may be incomplete.
    try { run('git', ['fetch', '--no-tags', 'origin', 'main']); } catch { /* best effort */ }
    const out2 = run('git', ['ls-tree', '-r', '--name-only', ref, '--', 'packages/database/prisma/migrations/']).trim();
    names = migrationNamesFromTreePaths(out2.split('\n'));
  }
  if (names.length === 0) {
    const debug = out.split('\n').filter(Boolean).slice(0, 5).join(',');
    throw new Error(`No migrations found for ${ref} (sample=${debug})`);
  }
  return names;
}
const baselineMigrations = listMigrations(BASELINE_SHA);
const currentMigrations = listMigrations('HEAD');

const pending = pendingMigrations(baselineMigrations, currentMigrations);
const report = { baselineSha: BASELINE_SHA, baselineMigrationCount: baselineMigrations.length, currentMigrationCount: currentMigrations.length, pendingMigrations: pending, steps: [] };

function step(name, fn) {
  const started = Date.now();
  try {
    const detail = fn();
    report.steps.push({ name, status: 'ok', ms: Date.now() - started, detail });
    process.stdout.write(`OK  ${name}\n`);
  } catch (e) {
    report.steps.push({ name, status: 'fail', ms: Date.now() - started, error: String(e?.message ?? e) });
    process.stderr.write(`FAIL ${name}: ${e?.message ?? e}\n`);
    throw e;
  } finally {
    writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  }
}

step('baseline-migrations-listed', () => ({ baseline: baselineMigrations.length, pending }));

step('apply-baseline-migrations', () => {
  psql(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id" VARCHAR(36) PRIMARY KEY,
    "checksum" VARCHAR(64) NOT NULL,
    "finished_at" TIMESTAMPTZ,
    "migration_name" VARCHAR(255) NOT NULL,
    "logs" TEXT,
    "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "applied_steps_count" INTEGER NOT NULL DEFAULT 0
  );`);
  for (const m of baselineMigrations) {
    const sql = run('git', ['show', `${BASELINE_SHA}:packages/database/prisma/migrations/${m}/migration.sql`]);
    const file = path.join(outDir, `${m}.sql`);
    writeFileSync(file, sql);
    psqlFile(file);
    const id = sha256(m).slice(0, 8) + '-' + sha256(m).slice(8, 12) + '-' + sha256(m).slice(12, 16) + '-' + sha256(m).slice(16, 20) + '-' + sha256(m).slice(20, 32);
    const checksum = sha256(sql);
    const escapedName = m.replace(/'/g, "''");
    psql(`INSERT INTO "_prisma_migrations" ("id","checksum","finished_at","migration_name","logs","rolled_back_at","started_at","applied_steps_count") VALUES ('${id}','${checksum}',now(),'${escapedName}',NULL,NULL,now(),1) ON CONFLICT ("id") DO NOTHING;`);
  }
  return { applied: baselineMigrations.length };
});

const ORG = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const CAMPAIGN = '44444444-4444-4444-8444-444444444444';
const EXECUTION = '55555555-5555-4555-8555-555555555555';

step('seed-baseline-synthetic-history', () => {
  // Organization insert fires a deferrable "exactly one OWNER" trigger, so org+owner membership must commit together.
  psql(`BEGIN;
INSERT INTO organizations (id, slug, name, updated_at) VALUES ('${ORG}'::uuid,'baseline-org','Baseline Org',now()), ('${ORG_B}'::uuid,'baseline-org-b','Baseline Org B',now()) ON CONFLICT (id) DO NOTHING;
INSERT INTO users (id, email, password_hash, updated_at) VALUES ('${USER}'::uuid,'baseline@example.test','x',now()) ON CONFLICT (id) DO NOTHING;
INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES ('${ORG}'::uuid,'${USER}'::uuid,'OWNER',now()) ON CONFLICT DO NOTHING;
INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES ('${ORG_B}'::uuid,'${USER}'::uuid,'OWNER',now()) ON CONFLICT DO NOTHING;
COMMIT;`);
  psql(`INSERT INTO campaigns (id, organization_id, name, status, created_by_user_id, updated_at) VALUES ('${CAMPAIGN}'::uuid,'${ORG}'::uuid,'Baseline Campaign','DRAFT','${USER}'::uuid,now()) ON CONFLICT (organization_id,id) DO NOTHING;`);
  psql(`INSERT INTO campaign_executions (organization_id, id, campaign_id, created_at) VALUES ('${ORG}'::uuid,'${EXECUTION}'::uuid,'${CAMPAIGN}'::uuid,now()) ON CONFLICT (organization_id,id) DO NOTHING;`);
  const count = psql(`SELECT count(*) FROM campaign_executions WHERE organization_id='${ORG}'::uuid;`).trim();
  return { executionCount: count };
});

step('apply-pending-migrations', () => {
  for (const m of pending) {
    const sql = readFileSync(path.join('packages/database/prisma/migrations', m, 'migration.sql'), 'utf8');
    const file = path.join(outDir, `pending-${m}.sql`);
    writeFileSync(file, sql);
    psqlFile(file);
    const id = sha256('pending-' + m).slice(0, 8) + '-' + sha256(m + 'p').slice(8, 12) + '-' + sha256(m + 'p').slice(12, 16) + '-' + sha256(m + 'p').slice(16, 20) + '-' + sha256(m + 'p').slice(20, 32);
    const checksum = sha256(sql);
    const escapedName = m.replace(/'/g, "''");
    psql(`INSERT INTO "_prisma_migrations" ("id","checksum","finished_at","migration_name","logs","rolled_back_at","started_at","applied_steps_count") VALUES ('${id}','${checksum}',now(),'${escapedName}',NULL,NULL,now(),1) ON CONFLICT ("id") DO NOTHING;`);
  }
  const names = psql(`SELECT migration_name FROM _prisma_migrations ORDER BY started_at, migration_name;`).trim();
  return { applied: pending, migrationRows: names.split('\n').filter(Boolean).length };
});

step('verify-legacy-backfill-defaults', () => {
  const row = psql(`SELECT status, dispatch_epoch, per_attempt_minor::text, policy_version, actor_user_id::text, organization_id::text, campaign_id::text FROM campaign_executions WHERE id='${EXECUTION}'::uuid;`).trim();
  const [status, dispatchEpoch, perAttemptMinor, policyVersion, actorUserId, orgId, campaignId] = row.split('|');
  const ok = status === 'ENQUEUED' && dispatchEpoch === '0' && perAttemptMinor === '0' && policyVersion === 'legacy-backfill' && actorUserId === '00000000-0000-0000-0000-000000000000' && orgId === ORG && campaignId === CAMPAIGN;
  if (!ok) throw new Error('unexpected backfill row: ' + row);
  return { status, dispatchEpoch, perAttemptMinor, policyVersion, actorUserId };
});

step('verify-trigger-blocks-prohibited-mutations', () => {
  const mustFail = (name, sql) => {
    try { psql(sql); throw new Error(name + ' unexpectedly succeeded'); }
    catch (e) { if (String(e.message).includes('unexpectedly succeeded')) throw e; return name + ':blocked'; }
  };
  const results = [
    mustFail('delete', `DELETE FROM campaign_executions WHERE id='${EXECUTION}'::uuid;`),
    mustFail('org-change', `UPDATE campaign_executions SET organization_id='${ORG_B}'::uuid WHERE id='${EXECUTION}'::uuid;`),
    mustFail('actor-change', `UPDATE campaign_executions SET actor_user_id='${USER}'::uuid WHERE id='${EXECUTION}'::uuid;`),
    mustFail('amount-change', `UPDATE campaign_executions SET per_attempt_minor=999 WHERE id='${EXECUTION}'::uuid;`),
    mustFail('policy-change', `UPDATE campaign_executions SET policy_version='x' WHERE id='${EXECUTION}'::uuid;`),
  ];
  psql(`UPDATE campaign_executions SET status='CANCELLED', dispatch_epoch=1, updated_at=now() WHERE id='${EXECUTION}'::uuid;`);
  const after = psql(`SELECT status, dispatch_epoch FROM campaign_executions WHERE id='${EXECUTION}'::uuid;`).trim();
  if (after !== 'CANCELLED|1') throw new Error('allowed lifecycle update failed: ' + after);
  results.push('lifecycle-update:ok');
  return results;
});

step('verify-legacy-execution-not-dispatchable', () => {
  const attempts = psql(`SELECT count(*) FROM call_attempts WHERE execution_id='${EXECUTION}'::uuid;`).trim();
  const reservations = psql(`SELECT count(*) FROM campaign_dispatch_reservations WHERE organization_id='${ORG}'::uuid;`).trim();
  const ledger = psql(`SELECT count(*) FROM wallet_ledger_entries WHERE organization_id='${ORG}'::uuid;`).trim();
  if (attempts !== '0' || reservations !== '0' || ledger !== '0') {
    throw new Error(`unexpected side effects attempts=${attempts} reservations=${reservations} ledger=${ledger}`);
  }
  const status = psql(`SELECT status FROM campaign_executions WHERE id='${EXECUTION}'::uuid;`).trim();
  if (status === 'ENQUEUED') throw new Error('legacy execution remained ENQUEUED');
  return { attempts, reservations, ledger, finalStatus: status };
});

writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
process.stdout.write('campaign-baseline-rehearsal complete\n');

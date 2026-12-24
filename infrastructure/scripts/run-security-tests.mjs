import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import ts from 'typescript';
const baseline = process.argv.includes('--baseline');
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { composeArguments, localComposeConfig } from './local-compose.mjs';
import { assertSecurityTestDatabase } from './security-test-config.mjs';

loadEnvFiles();
const configured = assertSecurityTestDatabase(
  requireEnv('DATABASE_URL'),
  process.env.NODE_ENV,
  localComposeConfig().postgresPort,
  execFileSync(
    'docker',
    composeArguments(['port', 'postgres', '5432']),
    { encoding: 'utf8' },
  ),
);
const prefix = `rbac_security_${Date.now()}_${process.pid}`;
const created = [];
const directory = 'packages/database/prisma/migrations';
const allMigrations = readdirSync(directory)
  .filter((name) => /^\d/.test(name))
  .sort();
const boundary = allMigrations.indexOf('20261016170000_security_atomicity');
if (boundary < 0) throw new Error('Security migration missing');
const migrations = allMigrations.slice(0, boundary);
const remediation = allMigrations.slice(boundary);
if (
  remediation.join(',') !==
  '20261016170000_security_atomicity,20261016171000_invitation_origin,20261019120000_campaigns_rbac_003,20261019160000_customer_billing_rbac_004,20261020110000_rbac_007_emergency_stop,20261020180000_platform_owner_bootstrap,20261020181000_platform_owner_bootstrap_no_truncate,20261020182000_platform_owner_bootstrap_search_path,20261021120000_call_persistence,20261021150000_sensitive_audit_integrity,20261022110000_rbac_014_support_access_sessions,20261022120000_contacts_groups_import_w2_02,20261024180000_audio_assets_w3_02,20261025100000_audio_usage_trigger_error_mapping,20261025110000_campaign_builder_w3_03,20261030120000_payment_provider_configuration,20261107120000_payment_intent_foundation,20261119134000_rbac_015_custom_roles,20261120120000_audio_storage_bytea_w3_04,20261120130000_voice_provider_configuration,20261122120000_voice_callback_receipts,20261122121200_campaign_call_initiation_operation,20261122150000_durable_call_initiation_reconciliation,20261123110000_audio_usage_campaign_set_null,20261123120000_usage_settlement_w5_01,20261124130000_w601_campaign_reliability,20261125120000_w504_sms_fallback_operations,20261126000000_w504_sms_fallback_entitlement,20261129110000_audio_quota_alignment_w3_01,20261202000000_voice_tariffs_and_spending_cap,20261205180000_campaign_execution_activation_fields,20261205183000_campaign_execution_lifecycle_update_guard,20261205190000_campaign_execution_mutation_allowlist,20261207120000_settlement_provider_duration_and_pricing_snapshot,20261209120000_email_verification_tokens,20261209130000_user_email_verified,20261211090000_email_provider_management,20261211120000_platform_registration_setting,20261213120000_organization_lifecycle,20261213150000_phase_d_custom_role_archival,20261213170000_platform_admin_invitations,20261215180000_audio_assets_description,20261216152925_audio_asset_delete_set_null,20261216163859_audio_asset_operation_check_null,20261216175618_audio_asset_usage_trigger_set_null,20261216190000_manual_onboarding_invariants,20261217120000_voice_usage_fixed_charge_snapshot,20261220090000_campaign_activation_idempotency,20261223190000_platform_tariff_creator'
)
  throw new Error('Review migration rehearsal when adding a later migration.');
function psql(database, sql, expectFailure = false) {
  const result = spawnSync(
    'docker',
    [
      ...composeArguments(['exec', '-T', 'postgres']),
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'truevine',
      '-d',
      database,
      '-tAc',
      sql,
    ],
    { encoding: 'utf8' },
  );
  if (result.error) throw result.error;
  if (!expectFailure && result.status !== 0) throw new Error(result.stderr);
  return result;
}
function create(suffix, replayBase = true) {
  const name = `${prefix}_${suffix}`;
  psql('postgres', `CREATE DATABASE ${name}`);
  created.push(name);
  for (const migration of replayBase ? migrations : [])
    psql(name, readFileSync(join(directory, migration, 'migration.sql'), 'utf8'));
  return name;
}
function apply(name, expectFailure = false) {
  let result;
  for (const migration of remediation) {
    result = psql(
      name,
      readFileSync(join(directory, migration, 'migration.sql'), 'utf8'),
      expectFailure,
    );
    if (result.status !== 0) return result;
  }
  return result;
}
function seed(name, inconsistent) {
  const org = randomUUID(),
    owner = randomUUID(),
    other = randomUUID();
  psql(
    name,
    `INSERT INTO organizations(id,slug,name,updated_at) VALUES('${org}','fixture','Fixture',now());
    INSERT INTO users(id,email,password_hash,updated_at) VALUES('${owner}','owner@example.invalid','unusable',now()),('${other}','other@example.invalid','unusable',now());
    INSERT INTO memberships(organization_id,user_id,role,updated_at) VALUES('${org}','${owner}','OWNER',now())${inconsistent === 'owners' ? `,('${org}','${other}','OWNER',now())` : ''};
    INSERT INTO invitations(organization_id,id,email,role,token_hash,invited_by_user_id,expires_at,accepted_at,accepted_by_user_id)
      VALUES('${org}','${randomUUID()}','other@example.invalid','VIEWER','fixture-token-hash','${owner}',now()+interval '1 day',${inconsistent === 'identity' ? `now(),'${owner}'` : 'NULL,NULL'});`,
  );
}
function validateCleanup(name) {
  if (!name.startsWith(prefix + '_') || !/^rbac_security_\d+_\d+_[a-z]+$/.test(name))
    throw new Error('Refusing database cleanup outside this run.');
}

try {
  const empty = create('empty', baseline);
  if (!baseline) {
    const target = new URL(configured);
    target.pathname = '/' + empty;
    if (!process.env.npm_execpath) throw new Error('Use npm run test:security');
    execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'prisma:migrate:deploy'], {
      env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: target.toString() },
      stdio: 'inherit',
    });
  }
  if (!baseline) {
    process.stdout.write('PASS migration: empty database\n');
    const representative = create('representative');
    seed(representative);
    apply(representative);
    if (psql(representative, 'SELECT count(*) FROM memberships').stdout.trim() !== '1')
      throw new Error('Representative rows changed.');
    // Reviewed additive call migration: verify schema and guards on representative pre-existing data.
    if (
      psql(
        representative,
        "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('contacts','campaign_recipients','campaign_executions','call_attempts','call_operations','call_events')",
      ).stdout.trim() !== '6'
    )
      throw new Error('Call persistence tables missing after representative migration.');
    if (
      psql(
        representative,
        "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('recipients_immutable','executions_immutable','operations_immutable','events_append_only','attempts_guard','recipient_snapshot','recipients_no_truncate','executions_no_truncate','attempts_no_truncate','operations_no_truncate','events_no_truncate')",
      ).stdout.trim() !== '11'
    )
      throw new Error('Call history integrity triggers missing.');
    process.stdout.write(
      'PASS migration: existing representative rows preserved and call integrity guards installed\n',
    );
    for (const failure of ['owners', 'identity', 'ownerless']) {
      const database = create(failure);
      if (failure === 'ownerless')
        psql(
          database,
          `INSERT INTO organizations(id,slug,name,updated_at) VALUES('${randomUUID()}','empty','Ownerless',now())`,
        );
      else seed(database, failure);
      const before = psql(database, 'SELECT count(*) FROM memberships').stdout;
      const result = apply(database, true);
      if (!result.status || !result.stderr.includes('RBAC-001 migration refused:'))
        throw new Error('Inconsistent migration must fail with actionable diagnostic.');
      if (
        psql(database, 'SELECT count(*) FROM memberships').stdout !== before ||
        psql(
          database,
          "SELECT count(*) FROM pg_indexes WHERE indexname='memberships_single_owner'",
        ).stdout.trim() !== '0'
      )
        throw new Error('Failed migration left partial changes.');
      process.stdout.write(`PASS migration: ${failure} rejected without rewriting rows\n`);
    }
  }
  const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: new URL(configured).toString() };
  const testUrl = new URL(env.DATABASE_URL);
  testUrl.pathname = '/' + empty;
  env.DATABASE_URL = testUrl.toString();
  env.SECURITY_TEST_DATABASE = empty;
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw new Error('Run through npm run test:security.');
  if (baseline) {
    const original = execFileSync(
      'git',
      ['show', '087b190141fff16fc93d403fb018aada3f167dac:apps/api/src/auth/prisma-stores.ts'],
      { encoding: 'utf8' },
    );
    writeFileSync(
      'apps/api/dist/auth/prisma-stores-baseline.js',
      ts.transpileModule(original, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          experimentalDecorators: true,
        },
      }).outputText,
    );
    env.SECURITY_BASELINE = '1';
  }
  execFileSync(
    process.execPath,
    baseline
      ? [npmCli, 'run', 'test:e2e', '--workspace', '@truevine/api', '--', 'store-races']
      : [npmCli, 'run', 'test:e2e'],
    { env, stdio: 'inherit' },
  );
} finally {
  for (const name of created.reverse()) {
    validateCleanup(name);

    psql('postgres', `DROP DATABASE ${name}`);
  }
}

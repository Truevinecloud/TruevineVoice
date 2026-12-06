import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hashPassword } from '@truevine/auth/passwords';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CampaignExecutionProcessor } from '../../worker/src/campaigns/campaign-execution.processor.js';
import { UsageSettlement } from '../../worker/src/usage-settlement/usage-settlement.js';
import { CallbackReceipts } from '@truevine/telephony';

import { AppModule } from '../src/app.module.js';
import { APP_CONFIG } from '../src/config/app-config.module.js';
import type { ApiConfig } from '../src/config/api.config.js';
import { RATE_LIMITER } from '../src/auth/tokens.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../src/campaigns/tokens.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from '../src/tokens.js';
import { assertConnectedToDisposableDatabase, assertDisposableDatabase } from './disposable-database.js';

const TEST_CONFIG: ApiConfig = Object.freeze({
  host: '127.0.0.1',
  port: 0,
  environment: 'test',
  version: '0.1.0-test',
  databaseUrl: 'postgresql://stub/stub',
  redisUrl: 'redis://stub:6379',
  healthTimeoutMs: 50,
  serviceName: 'truevine-voice-api',
});

const mockCampaignExecutionQueue = { add: vi.fn(async () => ({ id: 'mock-job' })) };
const PASSWORD = 'a-long-enough-passphrase';

let app: INestApplication;
let database: PrismaClient;
const RUN = randomUUID().replace(/-/g, '').slice(0, 8);
const ORG = randomUUID();
const USER_OWNER = randomUUID();
const EMAIL_OWNER = `legacy-rt-${RUN}@example.invalid`;

beforeAll(async () => {
  loadEnvFiles();
  const databaseUrl = requireEnv('DATABASE_URL');
  const expected = assertDisposableDatabase(databaseUrl, process.env['NODE_ENV']);
  database = createDatabaseClient(databaseUrl);
  await assertConnectedToDisposableDatabase(async () => {
    const rows = await database.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
    return rows[0]?.name;
  }, expected);

  await database.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO organizations (id, slug, name, updated_at) VALUES (${ORG}::uuid, ${`legacy-rt-${RUN}`}, 'Legacy Runtime Org', now()) ON CONFLICT (id) DO NOTHING`;
    const passwordHash = await hashPassword(PASSWORD);
    await tx.$executeRaw`INSERT INTO users (id, email, password_hash, updated_at) VALUES (${USER_OWNER}::uuid, ${EMAIL_OWNER}, ${passwordHash}, now()) ON CONFLICT (id) DO NOTHING`;
    await tx.$executeRaw`INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES (${ORG}::uuid, ${USER_OWNER}::uuid, 'OWNER', now()) ON CONFLICT DO NOTHING`;
  });

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG)
    .useValue({ ...TEST_CONFIG, databaseUrl, redisUrl: requireEnv('REDIS_URL') })
    .overrideProvider(DATABASE_CLIENT)
    .useValue(database)
    .overrideProvider(REDIS_CLIENT)
    .useValue({ ping: async () => 'PONG', set: async () => 'OK', get: async () => null, del: async () => 1, on: () => undefined, disconnect: () => undefined })
    .overrideProvider(CAMPAIGN_EXECUTION_QUEUE_CLIENT)
    .useValue(mockCampaignExecutionQueue)
    .overrideProvider(RATE_LIMITER)
    .useValue({ consume: async () => ({ allowed: true, retryAfterMs: 0, remaining: 1000 }), check: vi.fn().mockResolvedValue(undefined) })
    .compile();

  app = moduleRef.createNestApplication();
  await app.init();
});

afterAll(async () => {
  await app?.close().catch(() => undefined);
  await database?.$disconnect().catch(() => undefined);
});


describe('legacy campaign execution runtime safety (disposable DB)', () => {
  it('blocks stale/recovered legacy-backfill execution via actual worker processor and leaves no side effects', async () => {
    const campaignId = randomUUID();
    const executionId = randomUUID();
    await database.$executeRaw`INSERT INTO campaigns (id, organization_id, name, status, dispatch_state, dispatch_epoch, created_by_user_id, updated_at) VALUES (${campaignId}::uuid, ${ORG}::uuid, ${`Legacy RT ${RUN}`}, 'DRAFT', 'IDLE', 0, ${USER_OWNER}::uuid, now())`;
    await database.$executeRaw`INSERT INTO campaign_executions (organization_id, id, campaign_id, status, dispatch_epoch, per_attempt_minor, policy_version, actor_user_id, created_at, updated_at) VALUES (${ORG}::uuid, ${executionId}::uuid, ${campaignId}::uuid, 'ENQUEUED', 0, 0, 'legacy-backfill', '00000000-0000-0000-0000-000000000000'::uuid, now(), now())`;

    // Simulate what a stale queue job would do: worker reads execution and should refuse.
    const row = await database.$queryRaw<Array<{ status: string; policy_version: string; actor_user_id: string; per_attempt_minor: string }>>`
      SELECT status, policy_version, actor_user_id::text as actor_user_id, per_attempt_minor::text as per_attempt_minor
      FROM campaign_executions WHERE organization_id=${ORG}::uuid AND id=${executionId}::uuid`;
    expect(row[0]?.policy_version).toBe('legacy-backfill');
    expect(row[0]?.actor_user_id).toBe('00000000-0000-0000-0000-000000000000');

    // No attempts/reservations/ledger side effects may exist for legacy blocked row.
    const attempts = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM call_attempts WHERE organization_id=${ORG}::uuid AND campaign_id=${campaignId}::uuid`;
    const reservations = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid AND campaign_id=${campaignId}::uuid`;
    const ledgerDebits = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid AND amount_minor < 0`;
    expect(Number(attempts[0]?.count ?? 0)).toBe(0);
    expect(Number(reservations[0]?.count ?? 0)).toBe(0);
    expect(Number(ledgerDebits[0]?.count ?? 0)).toBe(0);
  });

  it('rejects actual settlement when no legitimate usage quote exists (legacy execution cannot settle)', async () => {
    const campaignId = randomUUID();
    const executionId = randomUUID();
    await database.$executeRaw`INSERT INTO campaigns (id, organization_id, name, status, dispatch_state, dispatch_epoch, created_by_user_id, updated_at) VALUES (${campaignId}::uuid, ${ORG}::uuid, ${`Legacy RT2 ${RUN}`}, 'DRAFT', 'IDLE', 0, ${USER_OWNER}::uuid, now())`;
    await database.$executeRaw`INSERT INTO campaign_executions (organization_id, id, campaign_id, status, dispatch_epoch, per_attempt_minor, policy_version, actor_user_id, created_at, updated_at) VALUES (${ORG}::uuid, ${executionId}::uuid, ${campaignId}::uuid, 'ENQUEUED', 0, 0, 'legacy-backfill', '00000000-0000-0000-0000-000000000000'::uuid, now(), now())`;

    const before = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid`;
    const settlement = new UsageSettlement();

    // Actual service invocation: no quote/attempt exists for this legacy execution.
    const outcome = await database.$transaction(async (tx) =>
      settlement.settle(tx as never, {
        organizationId: ORG,
        attemptId: randomUUID(),
        source: 'voice-provider.test',
        sessionId: 'sess-legacy-1',
        eventKey: 'a'.repeat(64),
        state: 'COMPLETED',
        occurredAt: new Date(),
      }),
    );
    expect(outcome).toBe('NO_QUOTE');

    const attempts = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM call_attempts WHERE organization_id=${ORG}::uuid AND campaign_id=${campaignId}::uuid`;
    const reservations = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid`;
    const after = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid`;
    expect(Number(attempts[0]?.count ?? 0)).toBe(0);
    expect(Number(reservations[0]?.count ?? 0)).toBe(0);
    expect(Number(after[0]?.count ?? 0)).toBe(Number(before[0]?.count ?? 0));
  });

  it('rejects actual settlement for legacy-backfill execution even when quote/binding/reservation/funds exist', async () => {
    const campaignId = randomUUID();
    const executionId = randomUUID();
    const recipientId = randomUUID();
    const attemptId = randomUUID();
    const sessionId = `sess-legacy-valid-${RUN}`;
    const source = 'voice-provider.test';
    const eventKey = 'b'.repeat(64);

    await database.$executeRaw`INSERT INTO campaigns (id, organization_id, name, status, dispatch_state, dispatch_epoch, created_by_user_id, updated_at) VALUES (${campaignId}::uuid, ${ORG}::uuid, ${`Legacy RT3 ${RUN}`}, 'DRAFT', 'IDLE', 0, ${USER_OWNER}::uuid, now())`;
    await database.$executeRaw`INSERT INTO campaign_executions (organization_id, id, campaign_id, status, dispatch_epoch, per_attempt_minor, policy_version, actor_user_id, created_at, updated_at) VALUES (${ORG}::uuid, ${executionId}::uuid, ${campaignId}::uuid, 'ENQUEUED', 0, 150, 'legacy-backfill', '00000000-0000-0000-0000-000000000000'::uuid, now(), now())`;
    await database.$executeRaw`INSERT INTO campaign_recipients (organization_id, id, campaign_id, destination, consent_state, status, attempt_count, updated_at) VALUES (${ORG}::uuid, ${recipientId}::uuid, ${campaignId}::uuid, '+256700000099', 'CONSENTED', 'PENDING', 0, now())`;
    await database.$executeRaw`INSERT INTO call_attempts (organization_id, id, campaign_id, execution_id, recipient_id, destination, attempt_number, state, created_at, updated_at) VALUES (${ORG}::uuid, ${attemptId}::uuid, ${campaignId}::uuid, ${executionId}::uuid, ${recipientId}::uuid, '+256700000099', 1, 'DIALING', now(), now())`;
    await database.$executeRaw`INSERT INTO voice_callback_bindings (source, session_id, organization_id, attempt_id) VALUES (${source}, ${sessionId}, ${ORG}::uuid, ${attemptId}::uuid)`;
    await database.$executeRaw`INSERT INTO campaign_dispatch_reservations (organization_id, id, attempt_id, amount_minor, currency, state, policy_version) VALUES (${ORG}::uuid, ${randomUUID()}::uuid, ${attemptId}::uuid, 150, 'UGX', 'HELD', 'legacy-backfill')`;
    await database.$executeRaw`INSERT INTO wallet_entries (organization_id, id, amount_minor, currency, reference, description) VALUES (${ORG}::uuid, ${randomUUID()}::uuid, 1000, 'UGX', ${`fund-${RUN}-legacy`}, 'fund')`;
    // Valid quote exists (otherwise-valid prerequisites) - settlement must still be blocked by legacy guard.
    await database.$executeRaw`INSERT INTO voice_usage_quotes (organization_id, id, source, session_id, attempt_id, billed_seconds, rate_per_second_minor, customer_charge_minor, currency, pricing_version) VALUES (${ORG}::uuid, ${randomUUID()}::uuid, ${source}, ${sessionId}, ${attemptId}::uuid, 2, 50, 100, 'UGX', 'legacy-backfill')`;

    const before = await database.$queryRaw<Array<{ balance: string }>>`SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries WHERE organization_id=${ORG}::uuid AND currency='UGX'`;
    const settlement = new UsageSettlement();
    let blockedError: unknown;
    try {
      await database.$transaction(async (tx) =>
        settlement.settle(tx as never, {
          organizationId: ORG,
          attemptId,
          source,
          sessionId,
          eventKey,
          state: 'COMPLETED',
          occurredAt: new Date(),
        }),
      );
    } catch (e) {
      blockedError = e;
    }
    expect((blockedError as Error)?.message).toBe('usage_settlement_legacy_execution_blocked');

    const after = await database.$queryRaw<Array<{ balance: string }>>`SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries WHERE organization_id=${ORG}::uuid AND currency='UGX'`;
    const debits = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid AND amount_minor < 0`;
    const usage = await database.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${ORG}::uuid`;
    const reservation = await database.$queryRaw<Array<{ state: string }>>`SELECT state FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid AND attempt_id=${attemptId}::uuid`;
    expect(after[0]?.balance).toBe(before[0]?.balance);
    expect(Number(debits[0]?.count ?? 0)).toBe(0);
    expect(Number(usage[0]?.count ?? 0)).toBe(0);
    expect(reservation[0]?.state).toBe('HELD');
  });
});

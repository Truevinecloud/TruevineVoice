/**
 * PR #225 positive financial settlement integration (disposable DB/Redis/BullMQ).
 *
 * Proves one successful synthetic campaign execution end-to-end:
 * - actual CampaignActivationService activation
 * - real BullMQ queue publication + real worker consumption
 * - real CampaignExecutionProcessor + CampaignCallInitiationService + FakeVoiceAdapter
 * - actual callback handler (CallbackReceipts) + actual UsageSettlement.settle()
 * - real DB persistence: reservation, call attempt, binding, quote, debit, usage event
 * - duplicate callback does not create a second debit
 *
 * Runs only against disposable Postgres/Redis (assertDisposableDatabase guard).
 */
import { randomUUID, createHash } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hashPassword } from '@truevine/auth/passwords';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { Queue, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { APP_CONFIG } from '../src/config/app-config.module.js';
import type { ApiConfig } from '../src/config/api.config.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from '../src/tokens.js';
import { RATE_LIMITER } from '../src/auth/tokens.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../src/campaigns/tokens.js';
import { CampaignActivationService } from '../src/campaigns/campaign-activation.service.js';
import { assertDisposableDatabase, assertConnectedToDisposableDatabase } from './disposable-database.js';

import { CampaignExecutionProcessor } from '../../worker/src/campaigns/campaign-execution.processor.js';
import { CampaignExecutionClaimService } from '../../worker/src/campaigns/campaign-execution-claim.service.js';
import { CampaignCallInitiationService } from '../../worker/src/campaigns/campaign-call-initiation.service.js';
import { CallInitiationReconciliationService } from '../../worker/src/campaigns/call-initiation-reconciliation.service.js';
import { DispatchGuard } from '../../worker/src/reliability/dispatch-guard.service.js';
import { SyntheticDispatchCostPolicy } from '../../worker/src/reliability/dispatch-cost-policy.js';
import { UsageSettlement } from '../../worker/src/usage-settlement/usage-settlement.js';

import { FakeVoiceAdapter } from '@truevine/telephony';
import { CallbackReceipts, CALLBACK_SOURCES } from '@truevine/telephony';
import { createBullConnection } from '@truevine/queue';

const RUN = randomUUID().replace(/-/g, '').slice(0, 8);
const ORG = randomUUID();
const USER_OWNER = randomUUID();
const CAMPAIGN = randomUUID();
const GROUP = randomUUID();
const CONTACT = randomUUID();
const RECIPIENT = randomUUID();
const AUDIO = randomUUID();
const TARIFF = randomUUID();
const EMAIL_OWNER = `settle-owner-${RUN}@example.invalid`;

const RESERVE_MINOR = 150n;
const RATE_PER_SECOND_MINOR = 50n;
const BILLED_SECONDS = 2;
const CHARGE_MINOR = RATE_PER_SECOND_MINOR * BigInt(BILLED_SECONDS); // 100
const INITIAL_WALLET_MINOR = 1000n;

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

let app: INestApplication;
let database: PrismaClient;
let redisUrl: string;
let queue: Queue;
let activation: CampaignActivationService;

async function removeFixtures(client: PrismaClient): Promise<void> {
  await client.$executeRaw`DELETE FROM voice_usage_events WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM voice_usage_reversals WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM voice_usage_quotes WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM voice_callback_receipts WHERE session_id IN (SELECT session_id FROM voice_callback_bindings WHERE organization_id = ${ORG}::uuid)`;
  await client.$executeRaw`DELETE FROM voice_callback_bindings WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM call_events WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM call_initiation_reconciliations WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM campaign_dispatch_reservations WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM call_attempts WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM call_operations WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM campaign_executions WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM campaign_recipients WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM campaign_audience_groups WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM campaigns WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM contact_group_members WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM contact_groups WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM contacts WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM audio_assets WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM pricing_voice_tariffs WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM wallet_entries WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM memberships WHERE organization_id = ${ORG}::uuid`;
  await client.$executeRaw`DELETE FROM sessions WHERE user_id = ${USER_OWNER}::uuid`;
  await client.$executeRaw`DELETE FROM users WHERE id = ${USER_OWNER}::uuid`;
  await client.$executeRaw`DELETE FROM organizations WHERE id = ${ORG}::uuid`;
}

beforeAll(async () => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  const expected = assertDisposableDatabase(databaseUrl, process.env['NODE_ENV']);
  redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  database = createDatabaseClient(databaseUrl);
  await assertConnectedToDisposableDatabase(async () => {
    const rows = await database.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
    return rows[0]?.name;
  }, expected);
  await removeFixtures(database).catch(() => undefined);

  const passwordHash = await hashPassword('a-long-enough-passphrase');
  await database.$executeRaw`INSERT INTO organizations (id, slug, name, spending_cap_minor, updated_at) VALUES (${ORG}::uuid, ${`settle-${RUN}`}, 'Settlement Org', 1000000, now())`;
  await database.$executeRaw`INSERT INTO users (id, email, password_hash, updated_at) VALUES (${USER_OWNER}::uuid, ${EMAIL_OWNER}, ${passwordHash}, now())`;
  await database.$executeRaw`INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES (${ORG}::uuid, ${USER_OWNER}::uuid, 'OWNER', now())`;
  await database.$executeRaw`INSERT INTO audio_assets (organization_id, id, name, storage_key, mime_type, size_bytes, duration_seconds, status, created_by_id, updated_at) VALUES (${ORG}::uuid, ${AUDIO}::uuid, 'Msg', ${`audio/${RUN}.mp3`}, 'audio/mpeg', 1000, 10, 'READY', ${USER_OWNER}::uuid, now())`;
  await database.$executeRaw`INSERT INTO contact_groups (organization_id, id, name, created_by_id, updated_at) VALUES (${ORG}::uuid, ${GROUP}::uuid, 'G', ${USER_OWNER}::uuid, now())`;
  await database.$executeRaw`INSERT INTO contacts (organization_id, id, name, phone_e164, consent_state, created_by_id, updated_at) VALUES (${ORG}::uuid, ${CONTACT}::uuid, 'Alice', '+256700000001', 'CONSENTED', ${USER_OWNER}::uuid, now())`;
  await database.$executeRaw`INSERT INTO contact_group_members (organization_id, group_id, contact_id) VALUES (${ORG}::uuid, ${GROUP}::uuid, ${CONTACT}::uuid)`;
  await database.$executeRaw`INSERT INTO campaigns (id, organization_id, name, status, dispatch_state, dispatch_epoch, created_by_user_id, audio_organization_id, audio_asset_id, updated_at) VALUES (${CAMPAIGN}::uuid, ${ORG}::uuid, ${`Camp ${RUN}`}, 'DRAFT', 'IDLE', 0, ${USER_OWNER}::uuid, ${ORG}::uuid, ${AUDIO}::uuid, now())`;
  await database.$executeRaw`INSERT INTO campaign_audience_groups (organization_id, campaign_id, group_id) VALUES (${ORG}::uuid, ${CAMPAIGN}::uuid, ${GROUP}::uuid)`;
  await database.$executeRaw`INSERT INTO campaign_recipients (organization_id, id, campaign_id, contact_id, destination, consent_state, status, attempt_count, updated_at) VALUES (${ORG}::uuid, ${RECIPIENT}::uuid, ${CAMPAIGN}::uuid, ${CONTACT}::uuid, '+256700000001', 'CONSENTED', 'PENDING', 0, now())`;
  // Approved pricing tariff and sufficient wallet funds.
  await database.$executeRaw`INSERT INTO pricing_voice_tariffs (organization_id, id, status, currency, rate_per_second_minor, customer_charge_minor, effective_from, created_by_user_id, updated_at) VALUES (${ORG}::uuid, ${TARIFF}::uuid, 'APPROVED', 'UGX', ${RATE_PER_SECOND_MINOR.toString()}::bigint, 0, now() - interval '1 hour', ${USER_OWNER}::uuid, now())`;
  await database.$executeRaw`INSERT INTO wallet_entries (organization_id, id, amount_minor, currency, reference, description) VALUES (${ORG}::uuid, ${randomUUID()}::uuid, ${INITIAL_WALLET_MINOR.toString()}::bigint, 'UGX', ${`fund-${RUN}`}, 'test funding')`;

  const realQueue = new Queue('campaign-execution-settlement-test', { ...createBullConnection({ url: redisUrl } as never) });
  queue = realQueue;

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG).useValue(TEST_CONFIG)
    .overrideProvider(DATABASE_CLIENT).useValue(database)
    .overrideProvider(REDIS_CLIENT).useValue({ ping: async () => 'PONG', disconnect: () => undefined, url: redisUrl })
    .overrideProvider(CAMPAIGN_EXECUTION_QUEUE_CLIENT).useValue(realQueue)
    .overrideProvider(RATE_LIMITER).useValue({ consume: async () => ({ allowed: true, retryAfterMs: 0, remaining: 1000 }) })
    .compile();

  app = moduleRef.createNestApplication();
  await app.init();
  activation = app.get(CampaignActivationService);
});
afterAll(async () => {
  await queue?.close().catch(() => undefined);
  await app?.close().catch(() => undefined);
  await removeFixtures(database).catch(() => undefined);
  await database?.$disconnect().catch(() => undefined);
});

describe('PR #225 positive financial settlement (real services, disposable DB/Redis)', () => {
  it('activates, dispatches via real BullMQ worker/FakeVoiceAdapter, settles once, rejects duplicate callback', async () => {
    // --- ACTUAL ACTIVATION SERVICE ---
    const result = await activation.activate(ORG, USER_OWNER, CAMPAIGN, { status: 'ACTIVE' });
    expect(result.activation.campaignId).toBe(CAMPAIGN);
    expect(result.activation.status).toBe('ENQUEUED');
    expect(result.recipientCount).toBe(1);

    const execRows = await database.$queryRaw<Array<{ id: string; policy_version: string; actor_user_id: string; per_attempt_minor: string; dispatch_epoch: number }>>`
      SELECT id::text as id, policy_version, actor_user_id::text as actor_user_id, per_attempt_minor::text as per_attempt_minor, dispatch_epoch
      FROM campaign_executions WHERE organization_id=${ORG}::uuid AND campaign_id=${CAMPAIGN}::uuid`;
    expect(execRows).toHaveLength(1);
    const execution = execRows[0]!;
    expect(execution.policy_version).not.toBe('legacy-backfill');
    expect(execution.actor_user_id).toBe(USER_OWNER);
    expect(execution.dispatch_epoch).toBe(0);

    // Actual queue publication evidence: BullMQ job exists.
    const job = await queue.getJob(execution.id);
    expect(job).not.toBeNull();
    expect(job?.name).toBe('execute-campaign');
    expect(job?.data).toMatchObject({ organizationId: ORG, campaignId: CAMPAIGN, dispatchEpoch: 0 });

    // --- ACTUAL WORKER CONSUMPTION + DISPATCH (FakeVoiceAdapter) ---
    const adapter = new FakeVoiceAdapter();
    const dispatchGuard = new DispatchGuard(new SyntheticDispatchCostPolicy(RESERVE_MINOR));
    const claim = new CampaignExecutionClaimService(database as never);
    const reconciliation = new CallInitiationReconciliationService(database as never);
    const initiation = new CampaignCallInitiationService(
      claim,
      adapter as never,
      database as never,
      'fake',
      reconciliation,
      dispatchGuard,
    );
    const processor = new CampaignExecutionProcessor(
      { on: () => undefined, disconnect: () => undefined } as never,
      database as never,
      { environment: 'test', redisUrl, databaseUrl: process.env.DATABASE_URL } as never,
      initiation as never,
      'local',
    );

    // Consume the actual BullMQ job via a real BullMQ Worker.
    let processed: unknown;
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker('campaign-execution-settlement-test', async (j) => {
        processed = await processor.process(j.data as never);
        return processed;
      }, { ...createBullConnection({ url: redisUrl } as never), concurrency: 1 });
      worker.on('completed', () => { void worker.close().then(resolve).catch(reject); });
      worker.on('failed', (_j, err) => { void worker.close().then(() => reject(err)).catch(reject); });
      setTimeout(() => { void worker.close().then(() => reject(new Error('worker timeout'))); }, 15000);
    });

    const outcome = processed as { status: string; outcomes?: Array<{ result: { status: string; attemptId: string; providerCallId?: string } }> };
    expect(outcome.status).toBe('processed');
    expect(outcome.outcomes).toHaveLength(1);
    expect(outcome.outcomes?.[0]?.result.status).toBe('initiated');
    const attemptId = outcome.outcomes?.[0]?.result.attemptId as string;
    const providerCallId = (outcome.outcomes?.[0]?.result as { providerCallId: string }).providerCallId;
    expect(attemptId).toBeTruthy();
    expect(providerCallId).toBeTruthy();

    // Synthetic provider invoked exactly once (FakeVoiceAdapter records call).
    expect(adapter.calls).toHaveLength(1);
    expect(adapter.calls[0]?.callId).toBe(attemptId);

    // Call attempt + provider correlation persisted.
    const attemptRows = await database.$queryRaw<Array<{ id: string; state: string; destination: string }>>`
      SELECT id::text as id, state::text as state, destination FROM call_attempts WHERE organization_id=${ORG}::uuid AND campaign_id=${CAMPAIGN}::uuid`;
    expect(attemptRows).toHaveLength(1);
    expect(attemptRows[0]?.id).toBe(attemptId);
    expect(attemptRows[0]?.state).toBe('DIALING');

    const bindingRows = await database.$queryRaw<Array<{ source: string; session_id: string; attempt_id: string }>>`
      SELECT source, session_id, attempt_id::text as attempt_id FROM voice_callback_bindings WHERE organization_id=${ORG}::uuid AND attempt_id=${attemptId}::uuid`;
    expect(bindingRows).toHaveLength(1);
    expect(bindingRows[0]?.session_id).toBe(providerCallId);

    // Reservation created and held.
    const resRows = await database.$queryRaw<Array<{ amount_minor: string; state: string; policy_version: string }>>`
      SELECT amount_minor::text as amount_minor, state, policy_version FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid AND attempt_id=${attemptId}::uuid`;
    expect(resRows).toHaveLength(1);
    expect(resRows[0]?.amount_minor).toBe(RESERVE_MINOR.toString());
    expect(resRows[0]?.state).toBe('HELD');

    // Create actual usage quote (trusted rating boundary, real service) so settlement can debit.
    const settlement = new UsageSettlement();
    const sessionId = bindingRows[0]!.session_id;
    const source = bindingRows[0]!.source;
    await database.$transaction(async (tx) => {
      await settlement.quote(tx as never, {
        organizationId: ORG,
        attemptId,
        source,
        sessionId,
        billedSeconds: BILLED_SECONDS,
        ratePerSecondMinor: RATE_PER_SECOND_MINOR,
        customerChargeMinor: CHARGE_MINOR,
        pricingVersion: execution.policy_version,
      });
    });

    // --- ACTUAL CALLBACK HANDLER + ACTUAL SETTLEMENT ---
    const beforeBalanceRows = await database.$queryRaw<Array<{ balance: string }>>`
      SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries WHERE organization_id=${ORG}::uuid AND currency='UGX'`;
    const initialBalance = BigInt(beforeBalanceRows[0]?.balance ?? '0');
    expect(initialBalance).toBe(INITIAL_WALLET_MINOR);

    const receipts = new CallbackReceipts(database as never, { settlement: settlement as never });
    const occurredAt = new Date();
    const callback = {
      source,
      sessionId,
      eventKey: createHash('sha256').update(`settle-${RUN}-${attemptId}`).digest('hex'),
      state: 'COMPLETED' as const,
      receivedAt: occurredAt,
      occurredAt,
    };
    await receipts.receive(callback);
    const receiptRows = await database.$queryRaw<Array<{ id: string }>>`
      SELECT id::text as id FROM voice_callback_receipts WHERE source=${source} AND session_id=${sessionId} AND status='pending' ORDER BY next_run_at, id`;
    expect(receiptRows.length).toBeGreaterThan(0);
    for (const r of receiptRows) await receipts.process(r.id);

    const afterBalanceRows = await database.$queryRaw<Array<{ balance: string }>>`
      SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries WHERE organization_id=${ORG}::uuid AND currency='UGX'`;
    const finalBalance = BigInt(afterBalanceRows[0]?.balance ?? '0');
    expect(finalBalance).toBe(INITIAL_WALLET_MINOR - CHARGE_MINOR);

    const debitRows = await database.$queryRaw<Array<{ amount_minor: string; reference: string }>>`
      SELECT amount_minor::text as amount_minor, reference FROM wallet_entries WHERE organization_id=${ORG}::uuid AND amount_minor < 0 ORDER BY created_at`;
    expect(debitRows).toHaveLength(1);
    expect(debitRows[0]?.amount_minor).toBe((-CHARGE_MINOR).toString());

    const usageRows = await database.$queryRaw<Array<{ id: string; attempt_id: string; debit_entry_id: string; customer_charge_minor: string; receipt_event_key: string }>>`
      SELECT id::text as id, attempt_id::text as attempt_id, debit_entry_id::text as debit_entry_id, customer_charge_minor::text as customer_charge_minor, receipt_event_key
      FROM voice_usage_events WHERE organization_id=${ORG}::uuid`;
    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]?.attempt_id).toBe(attemptId);
    expect(usageRows[0]?.customer_charge_minor).toBe(CHARGE_MINOR.toString());
    expect(usageRows[0]?.receipt_event_key).toBe(callback.eventKey);

    const resAfter = await database.$queryRaw<Array<{ state: string }>>`
      SELECT state FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid AND attempt_id=${attemptId}::uuid`;
    expect(resAfter[0]?.state).toBe('SETTLED');

    // --- DUPLICATE CALLBACK REPLAY (same eventKey) ---
    await receipts.receive(callback);
    const dupRows = await database.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT id::text as id, status FROM voice_callback_receipts WHERE source=${source} AND session_id=${sessionId} ORDER BY received_at, id`;
    for (const r of dupRows.filter((x) => x.status === 'pending')) await receipts.process(r.id);

    const afterReplayBalanceRows = await database.$queryRaw<Array<{ balance: string }>>`
      SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries WHERE organization_id=${ORG}::uuid AND currency='UGX'`;
    expect(BigInt(afterReplayBalanceRows[0]?.balance ?? '0')).toBe(finalBalance);
    const debitRowsAfter = await database.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid AND amount_minor < 0`;
    const usageRowsAfter = await database.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${ORG}::uuid`;
    expect(Number(debitRowsAfter[0]?.count ?? 0)).toBe(1);
    expect(Number(usageRowsAfter[0]?.count ?? 0)).toBe(1);

    console.log(JSON.stringify({
      evidence: 'pr225-positive-settlement',
      initialBalance: initialBalance.toString(),
      reserveMinor: RESERVE_MINOR.toString(),
      expectedChargeMinor: CHARGE_MINOR.toString(),
      actualDebitMinor: debitRows[0]?.amount_minor,
      finalBalance: finalBalance.toString(),
      reservationState: resAfter[0]?.state,
      duplicateBalanceAfter: finalBalance.toString(),
      providerCallCount: adapter.calls.length,
      attemptId,
      providerCallId,
    }));
  });
});

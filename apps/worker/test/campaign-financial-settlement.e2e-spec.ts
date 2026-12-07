import { randomUUID, createHash } from 'node:crypto';

import { createDatabaseClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { Queue, Worker } from 'bullmq';
import { createBullConnection } from '@truevine/queue';
import { CallbackReceipts, FakeVoiceAdapter } from '@truevine/telephony';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CampaignExecutionProcessor } from '../src/campaigns/campaign-execution.processor.js';
import { CampaignExecutionClaimService } from '../src/campaigns/campaign-execution-claim.service.js';
import { CampaignCallInitiationService } from '../src/campaigns/campaign-call-initiation.service.js';
import { CallInitiationReconciliationService } from '../src/campaigns/call-initiation-reconciliation.service.js';
import { DispatchGuard } from '../src/reliability/dispatch-guard.service.js';
import { ExecutionSnapshotDispatchCostPolicy } from '../src/reliability/dispatch-cost-policy.js';
import { UsageSettlement } from '../src/usage-settlement/usage-settlement.js';

const RUN = randomUUID().replace(/-/g, '').slice(0, 8);
const ORG = randomUUID();
const USER = randomUUID();
const CAMPAIGN = randomUUID();
const GROUP = randomUUID();
const CONTACT = randomUUID();
const RECIPIENT = randomUUID();
const AUDIO = randomUUID();
const TARIFF = randomUUID();
const EXECUTION = randomUUID();

const RESERVE_MINOR = 150n;
const RATE_PER_SECOND_MINOR = 50n;
const BILLED_SECONDS = 2;
const CHARGE_MINOR = RATE_PER_SECOND_MINOR * BigInt(BILLED_SECONDS); // 100
const INITIAL_WALLET_MINOR = 1000n;

describe('PR225 positive campaign financial settlement (disposable DB/Redis/BullMQ)', () => {
  loadEnvFiles();
  const databaseUrl = process.env.DATABASE_URL ?? requireEnv('DATABASE_URL');
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const db = createDatabaseClient(databaseUrl);
  const queueName = `settlement-${RUN}`;
  const queue = new Queue(queueName, { ...createBullConnection({ url: redisUrl } as never) });

  beforeAll(async () => {
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO organizations (id, slug, name, spending_cap_minor, updated_at) VALUES (${ORG}::uuid, ${`settle-${RUN}`}, 'Settlement Org', 1000000, now())`;
      await tx.$executeRaw`INSERT INTO users (id, email, password_hash, updated_at) VALUES (${USER}::uuid, ${`settle-${RUN}@example.invalid`}, 'x', now())`;
      await tx.$executeRaw`INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES (${ORG}::uuid, ${USER}::uuid, 'OWNER', now())`;
      await tx.$executeRaw`INSERT INTO audio_assets (organization_id, id, created_by_user_id, name, source, mime_type, storage_key, checksum_sha256, byte_size, created_at) VALUES (${ORG}::uuid, ${AUDIO}::uuid, ${USER}::uuid, 'Msg', 'RECORDING', 'audio/mpeg', ${`${ORG}/audio/${RUN}.mp3`}, ${'a'.repeat(64)}, 1000, now())`;
      await tx.$executeRaw`INSERT INTO contact_groups (organization_id, id, name, normalized_name, created_by_user_id, updated_at) VALUES (${ORG}::uuid, ${GROUP}::uuid, 'G', ${`g-${RUN}`}, ${USER}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO contacts (organization_id, id, destination, phone_e164, label, voice_consent_at, voice_consent_source, voice_consent_purpose, voice_consent_evidence_reference, created_by_user_id, updated_at) VALUES (${ORG}::uuid, ${CONTACT}::uuid, '+256700000001', '+256700000001', 'Alice', now(), 'manual', 'marketing', ${`evidence-${RUN}`}, ${USER}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO contact_group_members (organization_id, group_id, contact_id) VALUES (${ORG}::uuid, ${GROUP}::uuid, ${CONTACT}::uuid)`;
      await tx.$executeRaw`INSERT INTO campaigns (id, organization_id, name, status, dispatch_state, dispatch_epoch, created_by_user_id, audio_organization_id, audio_asset_id, updated_at) VALUES (${CAMPAIGN}::uuid, ${ORG}::uuid, ${`Camp ${RUN}`}, 'ACTIVE', 'RUNNING', 0, ${USER}::uuid, ${ORG}::uuid, ${AUDIO}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO campaign_executions (
        organization_id, id, campaign_id, status, dispatch_epoch, per_attempt_minor, policy_version, actor_user_id,
        tariff_id, tariff_currency, tariff_rate_per_second_minor, tariff_fixed_charge_minor,
        billing_increment_seconds, rounding_mode, tariff_provider,
        created_at, updated_at
      ) VALUES (
        ${ORG}::uuid, ${EXECUTION}::uuid, ${CAMPAIGN}::uuid, 'ENQUEUED', 0, ${RESERVE_MINOR.toString()}::bigint, ${TARIFF}, ${USER}::uuid,
        ${TARIFF}::uuid, 'UGX', ${RATE_PER_SECOND_MINOR.toString()}::bigint, 0::bigint,
        1, 'CEIL', 'fake',
        now(), now()
      )`;
      await tx.$executeRaw`INSERT INTO campaign_audience_groups (organization_id, campaign_id, group_id) VALUES (${ORG}::uuid, ${CAMPAIGN}::uuid, ${GROUP}::uuid)`;
      await tx.$executeRaw`INSERT INTO campaign_recipients (organization_id, id, campaign_id, contact_id, destination) VALUES (${ORG}::uuid, ${RECIPIENT}::uuid, ${CAMPAIGN}::uuid, ${CONTACT}::uuid, '+256700000001')`;
      await tx.$executeRaw`INSERT INTO voice_tariffs (organization_id, id, name, currency, rate_per_second_minor, customer_charge_minor, status, effective_from, provider, created_by_user_id, updated_at) VALUES (${ORG}::uuid, ${TARIFF}::uuid, 'Test Tariff', 'UGX', ${RATE_PER_SECOND_MINOR.toString()}::bigint, 0, 'APPROVED', now() - interval '1 hour', 'fake', ${USER}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO wallet_entries (organization_id, id, amount_minor, currency, reference, description) VALUES (${ORG}::uuid, ${randomUUID()}::uuid, ${INITIAL_WALLET_MINOR.toString()}::bigint, 'UGX', ${`fund-${RUN}`}, 'test funding')`;
    });
  });

  afterAll(async () => {
    await queue.close().catch(() => undefined);
    await db.$disconnect().catch(() => undefined);
  });

  async function walletBalance(): Promise<bigint> {
    const rows = await db.$queryRaw<Array<{ balance: string }>>`SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries WHERE organization_id=${ORG}::uuid AND currency='UGX'`;
    return BigInt(rows[0]?.balance ?? '0');
  }
  async function heldReservationTotal(): Promise<bigint> {
    const rows = await db.$queryRaw<Array<{ total: string }>>`SELECT COALESCE(SUM(amount_minor),0)::text as total FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid AND currency='UGX' AND state='HELD'`;
    return BigInt(rows[0]?.total ?? '0');
  }
  async function availableBalance(): Promise<bigint> {
    return (await walletBalance()) - (await heldReservationTotal());
  }

  it('executes one synthetic campaign, settles once, releases unused reservation, blocks duplicate callback', async () => {
    // Before reservation
    expect(await walletBalance()).toBe(INITIAL_WALLET_MINOR);
    expect(await availableBalance()).toBe(INITIAL_WALLET_MINOR);

    // Execution row and campaign ACTIVE/RUNNING state were seeded in beforeAll;
    // publish the real BullMQ job as the activation path would.
    const published = await (queue as unknown as { add: (name: string, data: unknown, opts: unknown) => Promise<{ id?: string | null }> }).add('execute-campaign', { organizationId: ORG, campaignId: CAMPAIGN, dispatchEpoch: 0 }, { jobId: EXECUTION });
    expect(published.id).toBe(EXECUTION);

    // Real BullMQ worker consumes the actual job and runs real processor.
    const adapter = new FakeVoiceAdapter();
    // Avoid providerCallId collisions with other e2e steps sharing the disposable DB.
    (adapter as unknown as { sequence: number }).sequence = 1000;
    // Production pricing policy: reserve from the execution's approved snapshot.
    const dispatchGuard = new DispatchGuard(new ExecutionSnapshotDispatchCostPolicy());
    const claim = new CampaignExecutionClaimService(db as never);
    const reconciliation = new CallInitiationReconciliationService(db as never);
    const initiation = new CampaignCallInitiationService(claim, adapter as never, db as never, 'fake', reconciliation, dispatchGuard);
    const processor = new CampaignExecutionProcessor({ on: () => undefined, disconnect: () => undefined } as never, db as never, { environment: 'test', redisUrl, databaseUrl } as never, initiation as never, 'local');

    let processed: unknown;
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(queueName, async (j) => { processed = await processor.process(j.data as never); return processed; }, { ...createBullConnection({ url: redisUrl } as never), concurrency: 1 });
      worker.on('completed', () => { void worker.close().then(resolve).catch(reject); });
      worker.on('failed', (_j, err) => { void worker.close().then(() => reject(err)).catch(reject); });
      setTimeout(() => { void worker.close().then(() => reject(new Error('worker timeout'))); }, 15000);
    });

    const outcome = processed as { status: string; outcomes?: Array<{ result: { status: string; attemptId: string; providerCallId?: string } }> };
    expect(outcome.status).toBe('processed');
    expect(outcome.outcomes?.[0]?.result.status).toBe('initiated');
    const attemptId = outcome.outcomes?.[0]?.result.attemptId as string;
    expect(adapter.placedCallCount()).toBe(1);

    // After reservation (created by real DispatchGuard during initiation)
    expect(await walletBalance()).toBe(INITIAL_WALLET_MINOR);
    expect(await heldReservationTotal()).toBe(RESERVE_MINOR);
    expect(await availableBalance()).toBe(INITIAL_WALLET_MINOR - RESERVE_MINOR); // 850

    const bindingRows = await db.$queryRaw<Array<{ source: string; session_id: string }>>`SELECT source, session_id FROM voice_callback_bindings WHERE organization_id=${ORG}::uuid AND attempt_id=${attemptId}::uuid`;
    expect(bindingRows).toHaveLength(1);
    const sessionId = bindingRows[0]!.session_id;
    const source = bindingRows[0]!.source;

    // No manual quote: the real callback processing path must auto-create the
    // trusted quote from the approved tariff snapshot and verified duration.
    const settlement = new UsageSettlement();
    const receipts = new CallbackReceipts(db as never, { settlement: settlement as never });
    const answeredAt = new Date('2026-01-01T10:00:00.000Z');
    // Delayed callback arrival: provider-reported duration is the billing source of truth.
    const completedAt = new Date(answeredAt.getTime() + 45_000);
    const answeredKey = createHash('sha256').update(`settle-answered-${RUN}-${attemptId}`).digest('hex');
    const eventKey = createHash('sha256').update(`settle-${RUN}-${attemptId}`).digest('hex');
    // Real provider callbacks arrive in lifecycle order; COMPLETED is only legal after ANSWERED.
    await receipts.receive({ source, sessionId, eventKey: answeredKey, state: 'ANSWERED' as const, receivedAt: answeredAt, occurredAt: answeredAt });
    await receipts.receive({ source, sessionId, eventKey, state: 'COMPLETED' as const, receivedAt: completedAt, occurredAt: completedAt, providerDurationSeconds: BILLED_SECONDS });
    const pending = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source=${source} AND session_id=${sessionId} AND status='pending' ORDER BY next_run_at, id`;
    // Process ANSWERED before COMPLETED so the verified duration is available.
    const answeredReceipt = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source=${source} AND event_key=${answeredKey}`;
    const completedReceipt = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source=${source} AND event_key=${eventKey}`;
    expect(pending).toHaveLength(2);
    await receipts.process(answeredReceipt[0]!.id);
    await receipts.process(completedReceipt[0]!.id);

    // After successful settlement
    expect(await walletBalance()).toBe(INITIAL_WALLET_MINOR - CHARGE_MINOR); // 900
    expect(await heldReservationTotal()).toBe(0n); // reservation settled/released hold
    expect(await availableBalance()).toBe(INITIAL_WALLET_MINOR - CHARGE_MINOR); // 900
    const debitRows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid AND amount_minor < 0`;
    const usageRows = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${ORG}::uuid`;
    expect(Number(debitRows[0]?.count ?? 0)).toBe(1);
    expect(Number(usageRows[0]?.count ?? 0)).toBe(1);
    const res = await db.$queryRaw<Array<{ state: string; amount_minor: string }>>`SELECT state, amount_minor::text as amount_minor FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid AND attempt_id=${attemptId}::uuid`;
    expect(res[0]?.state).toBe('SETTLED');
    expect(res[0]?.amount_minor).toBe(RESERVE_MINOR.toString());
    // Unused reservation released = reserve - charge = 50 (hold no longer outstanding; only 100 debited)
    expect(RESERVE_MINOR - CHARGE_MINOR).toBe(50n);

    // Duplicate callback
    await receipts.receive({ source, sessionId, eventKey, state: 'COMPLETED' as const, receivedAt: completedAt, occurredAt: completedAt });
    const dupPending = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source=${source} AND session_id=${sessionId} AND status='pending'`;
    for (const r of dupPending) await receipts.process(r.id);
    expect(await walletBalance()).toBe(INITIAL_WALLET_MINOR - CHARGE_MINOR);
    expect(await availableBalance()).toBe(INITIAL_WALLET_MINOR - CHARGE_MINOR);
    const debitRows2 = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid AND amount_minor < 0`;
    const usageRows2 = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${ORG}::uuid`;
    expect(Number(debitRows2[0]?.count ?? 0)).toBe(1);
    expect(Number(usageRows2[0]?.count ?? 0)).toBe(1);
  });
});

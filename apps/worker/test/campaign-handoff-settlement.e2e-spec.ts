import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';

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
import { SyntheticDispatchCostPolicy } from '../src/reliability/dispatch-cost-policy.js';
import { UsageSettlement } from '../src/usage-settlement/usage-settlement.js';

const handoffFile = process.env.PR225_HANDOFF_FILE;
const maybe = handoffFile && fs.existsSync(handoffFile) ? describe : describe.skip;

maybe('PR225 handoff: worker consumes actual activation-generated job (disposable DB/Redis)', () => {
  loadEnvFiles();
  const databaseUrl = process.env.DATABASE_URL ?? requireEnv('DATABASE_URL');
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const db = createDatabaseClient(databaseUrl);
  const handoff = JSON.parse(fs.readFileSync(handoffFile!, 'utf8')) as { organizationId: string; campaignId: string; executionId: string; queueName: string; redisUrl?: string };

  const RESERVE_MINOR = 150n;
  const RATE_PER_SECOND_MINOR = 50n;
  const BILLED_SECONDS = 2;
  const CHARGE_MINOR = RATE_PER_SECOND_MINOR * BigInt(BILLED_SECONDS); // 100

  let queue: Queue;
  beforeAll(async () => { queue = new Queue(handoff.queueName, { ...createBullConnection({ url: (handoff.redisUrl ?? redisUrl) } as never) }); });
  afterAll(async () => { await queue?.close().catch(() => undefined); await db.$disconnect().catch(() => undefined); });

  async function walletBalance(): Promise<bigint> {
    const rows = await db.$queryRaw<Array<{ balance: string }>>`SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries WHERE organization_id=${handoff.organizationId}::uuid AND currency='UGX'`;
    return BigInt(rows[0]?.balance ?? '0');
  }
  async function heldReservationTotal(): Promise<bigint> {
    const rows = await db.$queryRaw<Array<{ total: string }>>`SELECT COALESCE(SUM(amount_minor),0)::text as total FROM campaign_dispatch_reservations WHERE organization_id=${handoff.organizationId}::uuid AND currency='UGX' AND state='HELD'`;
    return BigInt(rows[0]?.total ?? '0');
  }
  async function availableBalance(): Promise<bigint> { return (await walletBalance()) - (await heldReservationTotal()); }

  it('consumes activation-generated job and settles exactly once', async () => {
    const org = handoff.organizationId;
    const campaign = handoff.campaignId;
    const executionId = handoff.executionId;

    const existingJob = await queue.getJob(executionId);
    expect(existingJob).not.toBeNull();
    expect(existingJob?.name).toBe('execute-campaign');
    expect(existingJob?.data).toMatchObject({ organizationId: org, campaignId: campaign, dispatchEpoch: 0 });

    const execRows = await db.$queryRaw<Array<{ id: string; policy_version: string }>>`SELECT id::text as id, policy_version FROM campaign_executions WHERE organization_id=${org}::uuid AND id=${executionId}::uuid`;
    expect(execRows).toHaveLength(1);
    expect(execRows[0]?.policy_version).not.toBe('legacy-backfill');

    await db.$executeRaw`UPDATE campaigns SET status='ACTIVE', dispatch_state='RUNNING', updated_at=now() WHERE organization_id=${org}::uuid AND id=${campaign}::uuid`;

    const initialBalance = await walletBalance();
    expect(initialBalance).toBe(1000n);
    expect(await availableBalance()).toBe(1000n);

    const adapter = new FakeVoiceAdapter();
    const dispatchGuard = new DispatchGuard(new SyntheticDispatchCostPolicy(RESERVE_MINOR));
    const claim = new CampaignExecutionClaimService(db as never);
    const reconciliation = new CallInitiationReconciliationService(db as never);
    const initiation = new CampaignCallInitiationService(claim, adapter as never, db as never, 'fake', reconciliation, dispatchGuard);
    const processor = new CampaignExecutionProcessor({ on: () => undefined, disconnect: () => undefined } as never, db as never, { environment: 'test', redisUrl, databaseUrl } as never, initiation as never, 'local');

    let processed: unknown;
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(handoff.queueName, async (j) => { processed = await processor.process(j.data as never); return processed; }, { ...createBullConnection({ url: (handoff.redisUrl ?? redisUrl) } as never), concurrency: 1 });
      worker.on('completed', () => { void worker.close().then(resolve).catch(reject); });
      worker.on('failed', (_j, err) => { void worker.close().then(() => reject(err)).catch(reject); });
      setTimeout(() => { void worker.close().then(() => reject(new Error('worker timeout'))); }, 15000);
    });

    const outcome = processed as { status: string; outcomes?: Array<{ result: { status: string; attemptId: string } }> };
    expect(outcome.status).toBe('processed');
    expect(outcome.outcomes?.[0]?.result.status).toBe('initiated');
    const attemptId = outcome.outcomes?.[0]?.result.attemptId as string;
    expect(adapter.calls).toHaveLength(1);

    expect(await walletBalance()).toBe(1000n);
    expect(await heldReservationTotal()).toBe(RESERVE_MINOR);
    expect(await availableBalance()).toBe(850n);

    const bindingRows = await db.$queryRaw<Array<{ source: string; session_id: string }>>`SELECT source, session_id FROM voice_callback_bindings WHERE organization_id=${org}::uuid AND attempt_id=${attemptId}::uuid`;
    expect(bindingRows).toHaveLength(1);
    const sessionId = bindingRows[0]!.session_id;
    const source = bindingRows[0]!.source;

    const settlement = new UsageSettlement();
    await db.$transaction(async (tx) => {
      await settlement.quote(tx as never, { organizationId: org, attemptId, source, sessionId, billedSeconds: BILLED_SECONDS, ratePerSecondMinor: RATE_PER_SECOND_MINOR, customerChargeMinor: CHARGE_MINOR, pricingVersion: execRows[0]!.policy_version });
    });

    const receipts = new CallbackReceipts(db as never, { settlement: settlement as never });
    const occurredAt = new Date();
    const eventKey = createHash('sha256').update(`handoff-${executionId}-${attemptId}`).digest('hex');
    await receipts.receive({ source, sessionId, eventKey, state: 'COMPLETED' as const, receivedAt: occurredAt, occurredAt });
    const pending = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source=${source} AND session_id=${sessionId} AND status='pending' ORDER BY next_run_at, id`;
    for (const r of pending) await receipts.process(r.id);

    expect(await walletBalance()).toBe(900n);
    expect(await heldReservationTotal()).toBe(0n);
    expect(await availableBalance()).toBe(900n);
    const debits = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${org}::uuid AND amount_minor < 0`;
    const usage = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${org}::uuid`;
    expect(Number(debits[0]?.count ?? 0)).toBe(1);
    expect(Number(usage[0]?.count ?? 0)).toBe(1);

    await receipts.receive({ source, sessionId, eventKey, state: 'COMPLETED' as const, receivedAt: occurredAt, occurredAt });
    const dupPending = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source=${source} AND session_id=${sessionId} AND status='pending'`;
    for (const r of dupPending) await receipts.process(r.id);
    expect(await walletBalance()).toBe(900n);
    expect(await availableBalance()).toBe(900n);
    expect(Number((await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${org}::uuid AND amount_minor < 0`)[0]?.count ?? 0)).toBe(1);
    expect(Number((await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${org}::uuid`)[0]?.count ?? 0)).toBe(1);
  });
});

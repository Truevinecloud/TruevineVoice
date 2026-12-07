import fs from 'node:fs';

import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { loadEnvFiles } from '@truevine/shared';
import { createBullConnection } from '@truevine/queue';
import { CallbackReceipts, FakeVoiceAdapter } from '@truevine/telephony';
import { Queue, Worker } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CampaignExecutionClaimService } from '../src/campaigns/campaign-execution-claim.service.js';
import { CampaignExecutionProcessor } from '../src/campaigns/campaign-execution.processor.js';
import { CampaignCallInitiationService } from '../src/campaigns/campaign-call-initiation.service.js';
import { CallInitiationReconciliationService } from '../src/campaigns/call-initiation-reconciliation.service.js';
import { SyntheticDispatchCostPolicy } from '../src/reliability/dispatch-cost-policy.js';
import { DispatchGuard } from '../src/reliability/dispatch-guard.service.js';
import { UsageSettlement } from '../src/usage-settlement/usage-settlement.js';

interface Handoff {
  organizationId: string;
  campaignId: string;
  executionId: string;
  queueName: string;
  redisUrl: string;
  userId: string;
  recipientId: string;
}

// Runs only in the PR225 rehearsal workflow, which creates the handoff file.
describe.skipIf(!process.env.PR225_HANDOFF_FILE)('PR225 activation->worker same-job handoff (disposable DB/Redis)', () => {
  let db: PrismaClient;
  let queue: Queue;
  let handoff: Handoff;

  beforeAll(async () => {
    loadEnvFiles();
    const handoffFile = process.env.PR225_HANDOFF_FILE;
    if (!handoffFile) throw new Error('PR225_HANDOFF_FILE is required');
    handoff = JSON.parse(fs.readFileSync(handoffFile, 'utf8')) as Handoff;
    db = createDatabaseClient(process.env.DATABASE_URL!);
    queue = new Queue(handoff.queueName, { ...createBullConnection({ url: handoff.redisUrl } as never) });
  });

  afterAll(async () => {
    await queue?.close().catch(() => undefined);
    await db?.$disconnect().catch(() => undefined);
  });

  it('consumes the actual activation-generated BullMQ job and settles once with no double debit', async () => {
    const beforeJob = await (queue as unknown as { getJob(id: string): Promise<{ name?: string; data?: unknown } | undefined> }).getJob(handoff.executionId);
    expect(beforeJob).not.toBeNull();
    expect(beforeJob?.name).toBe('execute-campaign');
    expect(beforeJob?.data).toMatchObject({
      organizationId: handoff.organizationId,
      campaignId: handoff.campaignId,
      dispatchEpoch: 0,
    });

    const adapter = new FakeVoiceAdapter();
    // Avoid providerCallId collisions with other e2e steps sharing the disposable DB.
    (adapter as unknown as { sequence: number }).sequence = 2000;
    const dispatchGuard = new DispatchGuard(new SyntheticDispatchCostPolicy(150n));
    const claim = new CampaignExecutionClaimService(db as never);
    const reconciliation = new CallInitiationReconciliationService(db as never);
    const initiation = new CampaignCallInitiationService(claim, adapter as never, db as never, 'fake', reconciliation, dispatchGuard);
    const processor = new CampaignExecutionProcessor({ on: () => undefined, disconnect: () => undefined } as never, db as never, { environment: 'test', redisUrl: handoff.redisUrl, databaseUrl: process.env.DATABASE_URL } as never, initiation as never, 'local');

    let processed: unknown;
    const worker = new Worker(handoff.queueName, async (job) => {
      processed = await processor.process(job.data as never);
      return processed;
    }, { ...createBullConnection({ url: handoff.redisUrl } as never), concurrency: 1 });

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('handoff job timeout')), 30000);
      worker.on('completed', () => { clearTimeout(t); resolve(); });
      worker.on('failed', (_j, err) => { clearTimeout(t); reject(err); });
    });
    await worker.close();

    expect(processed).toMatchObject({ status: 'processed' });
    const outcomes = (processed as { outcomes?: Array<{ result: { status: string } }> }).outcomes ?? [];
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.result.status).toBe('initiated');

    const bindings = await db.$queryRaw<Array<{ session_id: string; attempt_id: string }>>`
      SELECT session_id, attempt_id::text as attempt_id FROM voice_callback_bindings
      WHERE organization_id=${handoff.organizationId}::uuid AND source='fake' LIMIT 1`;
    expect(bindings).toHaveLength(1);

    const settlement = new UsageSettlement();
    // Explicit trusted quote (tariff-based). Never derive charge from the reservation ceiling.
    const reserve = 150n;
    const ratePerSecondMinor = 50n;
    const billedSeconds = 2;
    const chargeMinor = ratePerSecondMinor * BigInt(billedSeconds); // 100
    await db.$transaction(async (tx) => {
      await settlement.quote(tx as never, {
        organizationId: handoff.organizationId,
        attemptId: bindings[0]!.attempt_id,
        source: 'fake',
        sessionId: bindings[0]!.session_id,
        billedSeconds,
        ratePerSecondMinor,
        customerChargeMinor: chargeMinor,
        pricingVersion: 'test-tariff-v1',
      });
    });

    const receipts = new CallbackReceipts(db as never, { settlement: settlement as never });
    const answeredAt = new Date(Date.now() - 2000);
    const completedAt = new Date();
    const answeredKey = 'a'.repeat(64);
    const eventKey = 'b'.repeat(64);
    // Legal lifecycle: ANSWERED (unbillable) then COMPLETED (billable settlement).
    await receipts.receive({ source: 'fake', sessionId: bindings[0]!.session_id, eventKey: answeredKey, state: 'ANSWERED' as const, receivedAt: answeredAt, occurredAt: answeredAt });
    await receipts.receive({ source: 'fake', sessionId: bindings[0]!.session_id, eventKey, state: 'COMPLETED' as const, receivedAt: completedAt, occurredAt: completedAt });
    const rows = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source='fake' AND session_id=${bindings[0]!.session_id} AND status='pending' ORDER BY next_run_at, id`;
    for (const r of rows) await receipts.process(r.id);

    // Duplicate COMPLETED callback: must not create a second debit.
    await receipts.receive({ source: 'fake', sessionId: bindings[0]!.session_id, eventKey, state: 'COMPLETED' as const, receivedAt: completedAt, occurredAt: completedAt });
    const duplicateRows = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source='fake' AND session_id=${bindings[0]!.session_id} AND status='pending'`;
    for (const r of duplicateRows) await receipts.process(r.id);

    const debits = await db.$queryRaw<Array<{ count: bigint; total: string }>>`
      SELECT count(*)::bigint as count, COALESCE(SUM(-amount_minor),0)::text as total FROM wallet_entries
      WHERE organization_id=${handoff.organizationId}::uuid AND amount_minor < 0`;
    expect(Number(debits[0]?.count ?? 0)).toBe(1);
    expect(BigInt(debits[0]?.total ?? '0')).toBe(chargeMinor);

    const usage = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${handoff.organizationId}::uuid`;
    expect(Number(usage[0]?.count ?? 0)).toBe(1);

    const reservation = await db.$queryRaw<Array<{ state: string; amount_minor: string }>>`
      SELECT state, amount_minor::text as amount_minor FROM campaign_dispatch_reservations WHERE organization_id=${handoff.organizationId}::uuid AND attempt_id=${bindings[0]!.attempt_id}::uuid`;
    expect(reservation[0]?.state).toBe('SETTLED');
    expect(reservation[0]?.amount_minor).toBe(reserve.toString());
    expect(reserve - chargeMinor).toBe(50n);

    expect((adapter as unknown as { callsByCallId: Map<string, unknown> }).callsByCallId.size).toBe(1);
  });
});

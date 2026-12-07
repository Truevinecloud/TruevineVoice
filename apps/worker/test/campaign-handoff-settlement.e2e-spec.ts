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
import { ExecutionSnapshotDispatchCostPolicy } from '../src/reliability/dispatch-cost-policy.js';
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
    // Production pricing policy: reservation comes from the activation-written execution snapshot.
    const dispatchGuard = new DispatchGuard(new ExecutionSnapshotDispatchCostPolicy());
    const claim = new CampaignExecutionClaimService(db as never);
    const reconciliation = new CallInitiationReconciliationService(db as never);
    const initiation = new CampaignCallInitiationService(claim, adapter as never, db as never, 'fake', reconciliation, dispatchGuard);
    const processor = new CampaignExecutionProcessor({ on: () => undefined, disconnect: () => undefined } as never, db as never, { environment: 'test', redisUrl: handoff.redisUrl, databaseUrl: process.env.DATABASE_URL } as never, initiation as never, 'local');

    const walletBefore = await db.$queryRaw<Array<{ balance: string }>>`
      SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries
      WHERE organization_id=${handoff.organizationId}::uuid AND currency='UGX'`;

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

    const reservationRows = await db.$queryRaw<Array<{ state: string; amount_minor: string; policy_version: string }>>`
      SELECT state, amount_minor::text as amount_minor, policy_version
      FROM campaign_dispatch_reservations WHERE organization_id=${handoff.organizationId}::uuid AND attempt_id=${bindings[0]!.attempt_id}::uuid`;
    expect(reservationRows).toHaveLength(1);
    expect(reservationRows[0]?.state).toBe('HELD');
    const reserve = BigInt(reservationRows[0]!.amount_minor);
    expect(reserve > 0n).toBe(true);
    expect(reservationRows[0]?.policy_version).toBeTruthy();
    expect(reservationRows[0]?.policy_version).not.toBe('legacy-backfill');

    // No pre-created quote: actual callback processing must auto-create it.
    const quotesBefore = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint as count FROM voice_usage_quotes WHERE organization_id=${handoff.organizationId}::uuid`;
    expect(Number(quotesBefore[0]?.count ?? 0)).toBe(0);

    const settlement = new UsageSettlement();
    const receipts = new CallbackReceipts(db as never, { settlement: settlement as never });
    const answeredAt = new Date('2026-01-01T10:00:00.000Z');
    const billedSeconds = 2;
    // Delayed callback arrival: occurredAt is much later than the provider-reported duration.
    const completedAt = new Date(answeredAt.getTime() + 45_000);
    const answeredKey = 'a'.repeat(64);
    const eventKey = 'b'.repeat(64);
    // Legal lifecycle: ANSWERED (unbillable) then COMPLETED (billable settlement).
    // Billable duration comes from verified provider evidence, not callback arrival.
    await receipts.receive({ source: 'fake', sessionId: bindings[0]!.session_id, eventKey: answeredKey, state: 'ANSWERED' as const, receivedAt: answeredAt, occurredAt: answeredAt });
    await receipts.receive({ source: 'fake', sessionId: bindings[0]!.session_id, eventKey, state: 'COMPLETED' as const, receivedAt: completedAt, occurredAt: completedAt, providerDurationSeconds: billedSeconds });
    const answeredReceipt = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source='fake' AND event_key=${answeredKey}`;
    const completedReceipt = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source='fake' AND event_key=${eventKey}`;
    await receipts.process(answeredReceipt[0]!.id);
    await receipts.process(completedReceipt[0]!.id);

    // Duplicate COMPLETED callback: must not create a second debit.
    await receipts.receive({ source: 'fake', sessionId: bindings[0]!.session_id, eventKey, state: 'COMPLETED' as const, receivedAt: completedAt, occurredAt: completedAt, providerDurationSeconds: billedSeconds });
    const duplicateRows = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text as id FROM voice_callback_receipts WHERE source='fake' AND session_id=${bindings[0]!.session_id} AND status='pending'`;
    for (const r of duplicateRows) await receipts.process(r.id);

    const debits = await db.$queryRaw<Array<{ count: bigint; total: string }>>`
      SELECT count(*)::bigint as count, COALESCE(SUM(-amount_minor),0)::text as total FROM wallet_entries
      WHERE organization_id=${handoff.organizationId}::uuid AND amount_minor < 0`;
    const chargeMinor = BigInt(debits[0]?.total ?? '0');
    expect(Number(debits[0]?.count ?? 0)).toBe(1);
    expect(chargeMinor > 0n).toBe(true);
    expect(chargeMinor < reserve).toBe(true); // actual usage, not reservation ceiling

    const usage = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint as count FROM voice_usage_events WHERE organization_id=${handoff.organizationId}::uuid`;
    expect(Number(usage[0]?.count ?? 0)).toBe(1);

    const quotesAfter = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint as count FROM voice_usage_quotes WHERE organization_id=${handoff.organizationId}::uuid`;
    expect(Number(quotesAfter[0]?.count ?? 0)).toBe(1);

    const reservationAfter = await db.$queryRaw<Array<{ state: string; amount_minor: string }>>`
      SELECT state, amount_minor::text as amount_minor FROM campaign_dispatch_reservations WHERE organization_id=${handoff.organizationId}::uuid AND attempt_id=${bindings[0]!.attempt_id}::uuid`;
    expect(reservationAfter[0]?.state).toBe('SETTLED');
    expect(reservationAfter[0]?.amount_minor).toBe(reserve.toString());
    expect(reserve - chargeMinor > 0n).toBe(true);

    const walletAfter = await db.$queryRaw<Array<{ balance: string }>>`
      SELECT COALESCE(SUM(amount_minor),0)::text as balance FROM wallet_entries
      WHERE organization_id=${handoff.organizationId}::uuid AND currency='UGX'`;
    const initial = BigInt(walletBefore[0]?.balance ?? '0');
    const finalBalance = BigInt(walletAfter[0]?.balance ?? '0');
    expect(finalBalance).toBe(initial - chargeMinor);
    expect(finalBalance).toBe(initial - reserve + (reserve - chargeMinor));

    expect((adapter as unknown as { callsByCallId: Map<string, unknown> }).callsByCallId.size).toBe(1);
  });
});

import { randomUUID } from 'node:crypto';
import { createDatabaseClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CampaignExecutionProcessor } from '../src/campaigns/campaign-execution.processor.js';

const ORG = randomUUID();
const USER = randomUUID();
const CAMPAIGN = randomUUID();
const EXECUTION = randomUUID();

describe('legacy campaign execution safety (disposable DB)', () => {
  loadEnvFiles();
  const db = createDatabaseClient(process.env.DATABASE_URL ?? requireEnv('DATABASE_URL'));
  const redis = { on: () => undefined, disconnect: () => undefined };

  beforeAll(async () => {
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO organizations (id, slug, name, updated_at) VALUES (${ORG}::uuid, ${`leg-${ORG.slice(0, 8)}`}, 'Legacy Org', now())`;
      await tx.$executeRaw`INSERT INTO users (id, email, password_hash, updated_at) VALUES (${USER}::uuid, ${`leg-${ORG.slice(0, 8)}@example.test`}, 'x', now())`;
      await tx.$executeRaw`INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES (${ORG}::uuid, ${USER}::uuid, 'OWNER', now())`;
      await tx.$executeRaw`INSERT INTO campaigns (id, organization_id, name, status, dispatch_state, dispatch_epoch, created_by_user_id, updated_at) VALUES (${CAMPAIGN}::uuid, ${ORG}::uuid, 'Legacy Campaign', 'DRAFT', 'RUNNING', 0, ${USER}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO campaign_executions (organization_id, id, campaign_id, status, dispatch_epoch, per_attempt_minor, policy_version, actor_user_id, created_at, updated_at) VALUES (${ORG}::uuid, ${EXECUTION}::uuid, ${CAMPAIGN}::uuid, 'ENQUEUED', 0, 0, 'legacy-backfill', '00000000-0000-0000-0000-000000000000'::uuid, now(), now())`;
    });
  });

  afterAll(async () => {
    await db.$executeRaw`DELETE FROM campaign_executions WHERE organization_id=${ORG}::uuid`.catch(() => undefined);
    await db.$executeRaw`DELETE FROM campaigns WHERE organization_id=${ORG}::uuid`.catch(() => undefined);
    await db.$executeRaw`DELETE FROM memberships WHERE organization_id=${ORG}::uuid`.catch(() => undefined);
    await db.$executeRaw`DELETE FROM users WHERE id=${USER}::uuid`.catch(() => undefined);
    await db.$executeRaw`DELETE FROM organizations WHERE id=${ORG}::uuid`.catch(() => undefined);
    await db.$disconnect().catch(() => undefined);
  });

  it('blocks stale/duplicate/recovered legacy-backfill queue jobs with no side effects', async () => {
    const processor = new CampaignExecutionProcessor(
      redis as never,
      db as never,
      { environment: 'test', redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379', databaseUrl: process.env.DATABASE_URL } as never,
      undefined,
      'local',
    );

    const payload = { organizationId: ORG, campaignId: CAMPAIGN, dispatchEpoch: 0 };
    const first = await processor.process(payload as never);
    const duplicate = await processor.process(payload as never);
    const staleEpoch = await processor.process({ ...payload, dispatchEpoch: 99 } as never);
    const recovered = await processor.process(payload as never);

    // Must never dispatch/initiate/settle; fail closed.
    for (const result of [first, duplicate, staleEpoch, recovered]) {
      expect(['legacy_backfill_blocked', 'not_active', 'stale_epoch', 'cancelled']).toContain(result.status);
    }

    const attempts = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM call_attempts WHERE organization_id=${ORG}::uuid`;
    const reservations = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM campaign_dispatch_reservations WHERE organization_id=${ORG}::uuid`;
    const ledger = await db.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint as count FROM wallet_entries WHERE organization_id=${ORG}::uuid`;
    expect(Number(attempts[0]?.count ?? 0)).toBe(0);
    expect(Number(reservations[0]?.count ?? 0)).toBe(0);
    expect(Number(ledger[0]?.count ?? 0)).toBe(0);
  });
});

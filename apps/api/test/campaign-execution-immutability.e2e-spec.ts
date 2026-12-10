/**
 * Campaign execution immutability trigger regression (hosted disposable DB).
 * Verifies mutable lifecycle allowlist and immutable identity/financial/history fields.
 */
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hashPassword } from '@truevine/auth/passwords';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { assertDisposableDatabase, assertConnectedToDisposableDatabase } from './disposable-database.js';
import { APP_CONFIG } from '../src/config/app-config.module.js';
import type { ApiConfig } from '../src/config/api.config.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from '../src/tokens.js';
import { RATE_LIMITER } from '../src/auth/tokens.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../src/campaigns/tokens.js';

const TEST_CONFIG: ApiConfig = Object.freeze({ host: '127.0.0.1', port: 0, environment: 'test', version: '0.1.0-test', databaseUrl: 'postgresql://stub/stub', redisUrl: 'redis://stub:6379', healthTimeoutMs: 50, publicRegistrationEnabled: false, serviceName: 'truevine-voice-api' });
const mockCampaignExecutionQueue = { add: vi.fn(async () => ({ id: 'mock-job' })) };
const PASSWORD = 'a-long-enough-passphrase';
let app: INestApplication; let database: PrismaClient;
const RUN = randomUUID().replace(/-/g, '').slice(0, 8);
const ORG = randomUUID(); const ORG_B = randomUUID();
const USER_OWNER = randomUUID(); const USER_ADMIN = randomUUID();
const EMAIL_OWNER = `owner+${RUN}@truevine.test`;
const EMAIL_ADMIN = `admin+${RUN}@truevine.test`;

beforeAll(async () => {
  loadEnvFiles();
  const databaseUrl = requireEnv('DATABASE_URL');
  const redisUrl = requireEnv('REDIS_URL');
  const expected = assertDisposableDatabase(databaseUrl, process.env['NODE_ENV']);
  database = createDatabaseClient(databaseUrl);
  await assertConnectedToDisposableDatabase(async () => {
    const rows = await database.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
    return rows[0]?.name;
  }, expected);

  const passwordHash = await hashPassword(PASSWORD);
  await database.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO organizations (id, slug, name, updated_at) VALUES
        (${ORG}::uuid, ${`exec-guard-${RUN}`}, ${`Exec Guard ${RUN}`}, now()),
        (${ORG_B}::uuid, ${`exec-guard-b-${RUN}`}, ${`Exec Guard B ${RUN}`}, now())
    `;
    await tx.$executeRaw`
      INSERT INTO users (id, email, password_hash, email_verified, updated_at) VALUES
        (${USER_OWNER}::uuid, ${EMAIL_OWNER}, ${passwordHash}, true, now()),
        (${USER_ADMIN}::uuid, ${EMAIL_ADMIN}, ${passwordHash}, true, now())
    `;
    await tx.$executeRaw`
      INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES
        (${ORG}::uuid, ${USER_OWNER}::uuid, 'OWNER', now()),
        (${ORG}::uuid, ${USER_ADMIN}::uuid, 'ADMIN', now()),
        (${ORG_B}::uuid, ${USER_ADMIN}::uuid, 'OWNER', now())
    `;
  });

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG).useValue({ ...TEST_CONFIG, databaseUrl, redisUrl })
    .overrideProvider(DATABASE_CLIENT).useValue(database)
    .overrideProvider(RATE_LIMITER).useValue({ check: vi.fn().mockResolvedValue(undefined) })
    .overrideProvider(REDIS_CLIENT).useValue({ ping: async () => 'PONG', set: async () => 'OK', get: async () => null, del: async () => 1, on: () => undefined, disconnect: () => undefined })
    .overrideProvider(CAMPAIGN_EXECUTION_QUEUE_CLIENT).useValue(mockCampaignExecutionQueue)
    .compile();
  app = moduleRef.createNestApplication({ logger: false }); await app.init();
});

afterAll(async () => {
  await database.campaign.deleteMany({ where: { organizationId: { in: [ORG, ORG_B] }, name: { startsWith: `Exec Guard ${RUN}` } } }).catch(() => undefined);
  await database.membership.deleteMany({ where: { organizationId: { in: [ORG, ORG_B] } } }).catch(() => undefined);
  await database.session.deleteMany({ where: { userId: { in: [USER_OWNER, USER_ADMIN] } } }).catch(() => undefined);
  await database.termsAcceptance.deleteMany({ where: { userId: { in: [USER_OWNER, USER_ADMIN] } } }).catch(() => undefined);
  await database.user.deleteMany({ where: { id: { in: [USER_OWNER, USER_ADMIN] } } }).catch(() => undefined);
  await database.organization.deleteMany({ where: { id: { in: [ORG, ORG_B] } } }).catch(() => undefined);
  await app?.close();
  await database.$disconnect().catch(() => undefined);
});

async function createCampaign(name: string): Promise<string> {
  const id = randomUUID();
  await database.campaign.create({ data: { organizationId: ORG, id, name, status: 'DRAFT', createdById: USER_OWNER } });
  return id;
}

describe('campaign execution immutability trigger', () => {
  it('allows lifecycle updates but rejects prohibited mutations and deletion', async () => {
    const campaignId = await createCampaign(`Exec Guard ${RUN}`);
    const execution = await database.campaignExecution.create({
      data: {
        organizationId: ORG,
        id: randomUUID(),
        campaignId,
        status: 'ENQUEUED',
        dispatchEpoch: 0,
        perAttemptMinor: 100n,
        policyVersion: 'test-v1',
        actorUserId: USER_OWNER,
      },
    });

    const updated = await database.campaignExecution.update({
      where: { organizationId_id: { organizationId: ORG, id: execution.id } },
      data: { status: 'SCHEDULED', dispatchEpoch: { increment: 1 }, scheduledAt: new Date(Date.now() + 60_000) },
    });
    expect(updated.status).toBe('SCHEDULED');
    expect(updated.dispatchEpoch).toBe(1);
    expect(updated.scheduledAt).not.toBeNull();

    await expect(database.$executeRawUnsafe(`UPDATE campaign_executions SET campaign_id = $1::uuid WHERE organization_id = $2::uuid AND id = $3::uuid`, randomUUID(), ORG, execution.id)).rejects.toThrow();
    await expect(database.$executeRawUnsafe(`UPDATE campaign_executions SET organization_id = $1::uuid WHERE organization_id = $2::uuid AND id = $3::uuid`, ORG_B, ORG, execution.id)).rejects.toThrow();
    await expect(database.$executeRawUnsafe(`UPDATE campaign_executions SET actor_user_id = $1::uuid WHERE organization_id = $2::uuid AND id = $3::uuid`, USER_ADMIN, ORG, execution.id)).rejects.toThrow();
    await expect(database.$executeRawUnsafe(`UPDATE campaign_executions SET per_attempt_minor = 999 WHERE organization_id = $1::uuid AND id = $2::uuid`, ORG, execution.id)).rejects.toThrow();
    await expect(database.$executeRawUnsafe(`UPDATE campaign_executions SET policy_version = 'tampered' WHERE organization_id = $1::uuid AND id = $2::uuid`, ORG, execution.id)).rejects.toThrow();
    await expect(database.$executeRawUnsafe(`UPDATE campaign_executions SET created_at = now() WHERE organization_id = $1::uuid AND id = $2::uuid`, ORG, execution.id)).rejects.toThrow();
    await expect(database.$executeRawUnsafe(`UPDATE campaign_executions SET id = $1::uuid WHERE organization_id = $2::uuid AND id = $3::uuid`, randomUUID(), ORG, execution.id)).rejects.toThrow();
    await expect(database.$executeRawUnsafe(`DELETE FROM campaign_executions WHERE organization_id = $1::uuid AND id = $2::uuid`, ORG, execution.id)).rejects.toThrow();

    const row = await database.campaignExecution.findUnique({ where: { organizationId_id: { organizationId: ORG, id: execution.id } } });
    expect(row?.status).toBe('SCHEDULED');
    expect(row?.campaignId).toBe(campaignId);
    expect(row?.organizationId).toBe(ORG);
    expect(row?.actorUserId).toBe(USER_OWNER);
    expect(row?.perAttemptMinor).toBe(100n);
    expect(row?.policyVersion).toBe('test-v1');
  });
});

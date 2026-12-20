import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hashPassword } from '@truevine/auth/passwords';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { Queue } from 'bullmq';
import type { QueueOptions } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBullConnectionOptions } from '@truevine/queue';

import { AppModule } from '../src/app.module.js';
import { APP_CONFIG } from '../src/config/app-config.module.js';
import type { ApiConfig } from '../src/config/api.config.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from '../src/tokens.js';
import { RATE_LIMITER } from '../src/auth/tokens.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../src/campaigns/tokens.js';
import { CampaignActivationService } from '../src/campaigns/campaign-activation.service.js';
import { assertDisposableDatabase, assertConnectedToDisposableDatabase } from './disposable-database.js';

const RUN = randomUUID().replace(/-/g, '').slice(0, 8);
const ORG = randomUUID();
const USER = randomUUID();
const CAMPAIGN = randomUUID();
const GROUP = randomUUID();
const AUDIO = randomUUID();
const TARIFF = randomUUID();
const EMAIL = `act-${RUN}@example.invalid`;

const TEST_CONFIG: ApiConfig = Object.freeze({
  host: '127.0.0.1', port: 0, environment: 'test', version: '0.1.0-test',
  databaseUrl: 'postgresql://stub/stub', redisUrl: 'redis://stub:6379',
  healthTimeoutMs: 50, publicRegistrationEnabled: false, serviceName: 'truevine-voice-api',
});

let app: INestApplication;
let db: PrismaClient;
let queue: Queue;
let activation: CampaignActivationService;

describe('CampaignActivationService integration (disposable DB/Redis)', () => {
  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error('DATABASE_URL is required');
    const expected = assertDisposableDatabase(databaseUrl, process.env['NODE_ENV']);
    const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
    db = createDatabaseClient(databaseUrl);
    await assertConnectedToDisposableDatabase(async () => (await db.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`)[0]?.name, expected);

    const passwordHash = await hashPassword('a-long-enough-passphrase');
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO organizations (id, slug, name, spending_cap_minor, updated_at) VALUES (${ORG}::uuid, ${`act-${RUN}`}, 'Act Org', 1000000, now())`;
      await tx.$executeRaw`INSERT INTO users (id, email, password_hash, email_verified, updated_at) VALUES (${USER}::uuid, ${EMAIL}, ${passwordHash}, true, now())`;
      await tx.$executeRaw`INSERT INTO memberships (organization_id, user_id, role, updated_at) VALUES (${ORG}::uuid, ${USER}::uuid, 'OWNER', now())`;
      await tx.$executeRaw`INSERT INTO audio_assets (organization_id, id, created_by_user_id, name, source, mime_type, storage_key, checksum_sha256, byte_size, created_at) VALUES (${ORG}::uuid, ${AUDIO}::uuid, ${USER}::uuid, 'Msg', 'RECORDING', 'audio/mpeg', ${`${ORG}/audio/${RUN}.mp3`}, ${'a'.repeat(64)}, 1000, now())`;
      await tx.$executeRaw`INSERT INTO contact_groups (organization_id, id, name, normalized_name, created_by_user_id, updated_at) VALUES (${ORG}::uuid, ${GROUP}::uuid, 'G', ${`g-${RUN}`}, ${USER}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO contacts (organization_id, id, destination, phone_e164, label, voice_consent_at, voice_consent_source, voice_consent_purpose, voice_consent_evidence_reference, created_by_user_id, updated_at) VALUES (${ORG}::uuid, ${randomUUID()}::uuid, '+256700000001', '+256700000001', 'Alice', now(), 'manual', 'marketing', ${`evidence-${RUN}`}, ${USER}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO contact_group_members (organization_id, group_id, contact_id) SELECT ${ORG}::uuid, ${GROUP}::uuid, id FROM contacts WHERE organization_id=${ORG}::uuid`;
      await tx.$executeRaw`INSERT INTO campaigns (id, organization_id, name, status, dispatch_state, dispatch_epoch, created_by_user_id, audio_organization_id, audio_asset_id, updated_at) VALUES (${CAMPAIGN}::uuid, ${ORG}::uuid, ${`Camp ${RUN}`}, 'DRAFT', 'RUNNING', 0, ${USER}::uuid, ${ORG}::uuid, ${AUDIO}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO campaign_audience_groups (organization_id, campaign_id, group_id) VALUES (${ORG}::uuid, ${CAMPAIGN}::uuid, ${GROUP}::uuid)`;
      await tx.$executeRaw`INSERT INTO voice_tariffs (organization_id, id, name, currency, rate_per_second_minor, customer_charge_minor, status, effective_from, provider, created_by_user_id, updated_at) VALUES (${ORG}::uuid, ${TARIFF}::uuid, 'Test Tariff', 'UGX', 50, 0, 'APPROVED', now() - interval '1 hour', 'fake', ${USER}::uuid, now())`;
      await tx.$executeRaw`INSERT INTO wallet_entries (organization_id, id, amount_minor, currency, reference, description) VALUES (${ORG}::uuid, ${randomUUID()}::uuid, 100000, 'UGX', ${`fund-${RUN}`}, 'funding')`;
    });

    queue = new Queue(`activation-${RUN}`, createBullConnectionOptions(redisUrl) as QueueOptions);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_CONFIG).useValue(TEST_CONFIG)
      .overrideProvider(DATABASE_CLIENT).useValue(db)
      .overrideProvider(REDIS_CLIENT).useValue({ ping: async () => 'PONG', disconnect: () => undefined, url: redisUrl })
      .overrideProvider(CAMPAIGN_EXECUTION_QUEUE_CLIENT).useValue(queue)
      .overrideProvider(RATE_LIMITER).useValue({ consume: async () => ({ allowed: true, retryAfterMs: 0, remaining: 1000 }) })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    activation = app.get(CampaignActivationService);
  });

  afterAll(async () => {
    await queue?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    await db?.$disconnect().catch(() => undefined);
  });

  it('activates via actual CampaignActivationService and publishes real BullMQ job', async () => {
    const idempotencyKey = `integration-${RUN}`;
    const result = await activation.activate(ORG, USER, CAMPAIGN, {
      status: 'ACTIVE',
      idempotencyKey,
    });
    expect(result.activation.campaignId).toBe(CAMPAIGN);
    expect(result.recipientCount).toBeGreaterThanOrEqual(1);

    const rows = await db.$queryRaw<Array<{ id: string; policy_version: string; actor_user_id: string; status: string; dispatch_epoch: number }>>`
      SELECT id::text as id, policy_version, actor_user_id::text as actor_user_id, status, dispatch_epoch
      FROM campaign_executions WHERE organization_id=${ORG}::uuid AND campaign_id=${CAMPAIGN}::uuid`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.actor_user_id).toBe(USER);
    expect(rows[0]?.policy_version).toBeTruthy();
    expect(rows[0]?.policy_version).not.toBe('legacy-backfill');
    expect(rows[0]?.status).toBe('ENQUEUED');

    const job = await queue.getJob(rows[0]!.id);
    expect(job).not.toBeNull();
    expect(job?.name).toBe('execute-campaign');
    expect(job?.data).toMatchObject({ organizationId: ORG, campaignId: CAMPAIGN, dispatchEpoch: 0 });

    const replay = await activation.activate(ORG, USER, CAMPAIGN, {
      status: 'ACTIVE',
      idempotencyKey,
    });
    expect(replay.replayed).toBe(true);
    expect(replay.activation.id).toBe(rows[0]!.id);
    expect(
      await db.campaignExecution.count({
        where: { organizationId: ORG, campaignId: CAMPAIGN },
      }),
    ).toBe(1);
    expect(await queue.getJob(rows[0]!.id)).not.toBeNull();

    const handoffFile = process.env.PR225_HANDOFF_FILE;
    if (handoffFile) {
      const fs = await import('node:fs');
      const path = await import('node:path');
      fs.mkdirSync(path.dirname(handoffFile), { recursive: true });
      fs.writeFileSync(handoffFile, JSON.stringify({
        organizationId: ORG, campaignId: CAMPAIGN, executionId: rows[0]!.id,
        queueName: `activation-${RUN}`, redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
        userId: USER, recipientId: (await db.$queryRaw<Array<{id:string}>>`SELECT id::text as id FROM campaign_recipients WHERE organization_id=${ORG}::uuid AND campaign_id=${CAMPAIGN}::uuid LIMIT 1`)[0]?.id,
      }));
    }
  });
});

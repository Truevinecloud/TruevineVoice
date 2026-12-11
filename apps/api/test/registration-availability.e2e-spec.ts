import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { APP_CONFIG } from '../src/config/app-config.module.js';
import type { ApiConfig } from '../src/config/api.config.js';
import { EMAIL_PROVIDER_STORE } from '../src/email-delivery/tokens.js';
import type { EmailProviderStore } from '../src/email-delivery/email-providers.store.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from '../src/tokens.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../src/campaigns/tokens.js';

/**
 * `GET /auth/registration-availability` over the real HTTP stack, with
 * infrastructure clients replaced by fakes so this file needs neither
 * PostgreSQL nor Redis. The endpoint is public: the sign-up page reads it
 * before any session exists.
 */

function testConfig(publicRegistrationEnabled: boolean): ApiConfig {
  return Object.freeze({
    host: '127.0.0.1',
    port: 0,
    environment: 'test',
    version: '0.1.0-test',
    databaseUrl: 'postgresql://stub/stub',
    redisUrl: 'redis://stub:6379',
    healthTimeoutMs: 50,
    publicRegistrationEnabled,
    serviceName: 'truevine-voice-api',
  });
}

/** Mock BullMQ queue: e2e tests exercise the API, not the worker. */
const mockCampaignExecutionQueue = {
  add: vi.fn(async () => ({ id: 'mock-job' })),
};

/**
 * Fakes must satisfy the full lifecycle contract, not just their surface:
 * `InfrastructureLifecycle` disconnects these clients on shutdown.
 */
function fakeDatabase(): unknown {
  return {
    $queryRaw: vi.fn(async () => [{ '?column?': 1 }]),
    $disconnect: vi.fn().mockResolvedValue(undefined),
  };
}

function fakeRedis(): unknown {
  return { ping: vi.fn(async () => 'PONG'), disconnect: vi.fn() };
}

/**
 * Minimal email-provider store fake: only the runtime registration gate is
 * exercised by this spec. Effective availability is deployment flag AND
 * runtime setting, so each app variant pins the runtime row it simulates.
 */
function fakeStore(runtimeEnabled: boolean): EmailProviderStore {
  return {
    getRegistrationSetting: async () =>
      runtimeEnabled
        ? {
            id: 'public_registration',
            enabled: true,
            version: 1,
            updatedByUserId: 'platform-owner',
            updatedAt: new Date('2026-12-11T00:00:00.000Z'),
          }
        : undefined,
    findActive: async () => undefined,
  } as unknown as EmailProviderStore;
}

async function createTestApp(config: ApiConfig, runtimeEnabled: boolean): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG)
    .useValue(config)
    .overrideProvider(EMAIL_PROVIDER_STORE)
    .useValue(fakeStore(runtimeEnabled))
    .overrideProvider(DATABASE_CLIENT)
    .useValue(fakeDatabase())
    .overrideProvider(REDIS_CLIENT)
    .useValue(fakeRedis())
    .overrideProvider(CAMPAIGN_EXECUTION_QUEUE_CLIENT)
    .useValue(mockCampaignExecutionQueue)
    .compile();

  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe('GET /auth/registration-availability', () => {
  let disabledApp: INestApplication;
  let gatedApp: INestApplication;
  let enabledApp: INestApplication;

  beforeAll(async () => {
    // Deployment flag off: closed even with the runtime toggle on.
    disabledApp = await createTestApp(testConfig(false), true);
    // Deployment flag on, runtime toggle off: still closed (fail closed).
    gatedApp = await createTestApp(testConfig(true), false);
    // Both gates on: open.
    enabledApp = await createTestApp(testConfig(true), true);
  });

  afterAll(async () => {
    if (disabledApp) await disabledApp.close();
    if (gatedApp) await gatedApp.close();
    if (enabledApp) await enabledApp.close();
  });

  it('reports registration as disabled when the deployment gate is off, without a session', async () => {
    const response = await request(disabledApp.getHttpServer())
      .get('/auth/registration-availability')
      .expect(200);

    expect(response.body).toEqual({ registrationEnabled: false });
  });

  it('reports registration as disabled when the deployment gate is on but the runtime setting is off', async () => {
    const response = await request(gatedApp.getHttpServer())
      .get('/auth/registration-availability')
      .expect(200);

    expect(response.body).toEqual({ registrationEnabled: false });
  });

  it('reports registration as enabled only when both gates are on, without a session', async () => {
    const response = await request(enabledApp.getHttpServer())
      .get('/auth/registration-availability')
      .expect(200);

    expect(response.body).toEqual({ registrationEnabled: true });
  });
});

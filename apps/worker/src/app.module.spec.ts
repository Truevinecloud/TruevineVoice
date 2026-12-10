import { Test } from '@nestjs/testing';
import { FakeVoiceAdapter, VOICE_CREDENTIAL_KEY } from '@truevine/telephony';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from './app.module.js';
import { CALLBACK_JOB_RUNNER, CALLBACK_SETTLEMENT } from './callbacks/callback-worker.tokens.js';
import { CALLBACK_SOURCE, VOICE_PORT } from './campaigns/campaign-execution.tokens.js';
import { CampaignCallInitiationService } from './campaigns/campaign-call-initiation.service.js';
import { CampaignExecutionProcessor } from './campaigns/campaign-execution.processor.js';
import { QueueMetricsService } from './health/queue-metrics.service.js';
import { WorkerReadinessService } from './health/worker-readiness.service.js';
import { DISPATCH_COST_POLICY, type DispatchCostPolicy } from './reliability/dispatch-cost-policy.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from './tokens.js';
import {
  VOICE_EMERGENCY_STOP,
  VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
  VOICE_RUNTIME_CONFIG_ENABLED,
  VOICE_RUNTIME_ENVIRONMENT,
} from './voice-providers/voice-runtime.tokens.js';
import { VoiceRuntimeUnavailableError } from './voice-providers/voice-runtime.service.js';

const bullmq = vi.hoisted(() => ({
  queues: [] as string[],
  workers: [] as string[],
}));

vi.mock('bullmq', () => ({
  Queue: class {
    constructor(name: string) {
      bullmq.queues.push(name);
    }
    on(): void {}
    async close(): Promise<void> {}
  },
  Worker: class {
    constructor(name: string) {
      bullmq.workers.push(name);
    }
    on(): void {}
    async close(): Promise<void> {}
    async waitUntilReady(): Promise<void> {}
  },
}));

describe('AppModule fail-closed registration', () => {
  beforeEach(() => {
    bullmq.queues.length = 0;
    bullmq.workers.length = 0;
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('REDIS_URL', 'redis://localhost:56379');
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:55432/truevine_voice');
    vi.stubEnv('CAMPAIGN_EXECUTION_MODE', 'disabled');
    vi.stubEnv('CAMPAIGN_EXECUTION_QUEUE_NAME', 'campaign-execution');
    vi.stubEnv('AT_VOICE_PROVIDER', '');
    vi.stubEnv('VOICE_CALLBACK_DATABASE_URL', '');
    vi.stubEnv('VOICE_USAGE_BILLING_AUTHORIZED', '');
    vi.stubEnv('VOICE_RUNTIME_CONFIG_ENABLED', '');
    vi.stubEnv('VOICE_PROVIDER_ENVIRONMENT', '');
    vi.stubEnv('VOICE_PRODUCTION_ACTIVATION_AUTHORIZED', '');
    vi.stubEnv('VOICE_EMERGENCY_STOP', '');
    vi.stubEnv('VOICE_CREDENTIAL_ENCRYPTION_KEY', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('starts in production with disabled providers and no billable side effects', async () => {
    const database = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(async () => 1),
      $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(database)),
      $disconnect: vi.fn(async () => undefined),
    };
    const redis = {
      ping: vi.fn(async () => 'PONG'),
      disconnect: vi.fn(),
      duplicate: vi.fn(),
    };
    const callInitiation = { initiate: vi.fn(async () => ({ status: 'initiated' })) };

    const testingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE_CLIENT)
      .useValue(database)
      .overrideProvider(REDIS_CLIENT)
      .useValue(redis)
      .overrideProvider(WorkerReadinessService)
      .useValue({ onApplicationBootstrap: vi.fn(), onModuleDestroy: vi.fn() })
      .overrideProvider(QueueMetricsService)
      .useValue({ initialize: vi.fn(async () => undefined), collect: vi.fn(async () => []) })
      .overrideProvider(CampaignCallInitiationService)
      .useValue(callInitiation)
      .compile();

    const app = testingModule;
    await app.init();

    expect(bullmq.workers).toEqual([]);
    expect(bullmq.queues).toEqual([]);
    expect(app.get(VOICE_PORT, { strict: false })).toBeInstanceOf(FakeVoiceAdapter);
    expect(app.get(CALLBACK_SETTLEMENT, { strict: false })).toBeUndefined();
    expect(app.get(CALLBACK_JOB_RUNNER, { strict: false })).toBeUndefined();
    expect(app.get(CALLBACK_SOURCE, { strict: false })).toBe('fake');
    expect(app.get(VOICE_RUNTIME_CONFIG_ENABLED, { strict: false })).toBe(false);
    expect(app.get(VOICE_RUNTIME_ENVIRONMENT, { strict: false })).toBe('SANDBOX');
    expect(app.get(VOICE_PRODUCTION_ACTIVATION_AUTHORIZED, { strict: false })).toBe(false);
    expect(app.get(VOICE_EMERGENCY_STOP, { strict: false })).toBe(false);
    expect(app.get(VOICE_CREDENTIAL_KEY, { strict: false })).toBeNull();

    const policy = app.get<DispatchCostPolicy>(DISPATCH_COST_POLICY, { strict: false });
    await expect(
      policy.reserve({
        organizationId: 'org',
        campaignId: 'campaign',
        recipientId: 'recipient',
        attemptId: 'attempt',
        currency: 'UGX',
      }),
    ).resolves.toBeNull();

    await expect(
      app.get(CampaignExecutionProcessor, { strict: false }).process({
        organizationId: 'org',
        campaignId: 'campaign',
      }),
    ).resolves.toEqual({ status: 'disabled' });
    expect(callInitiation.initiate).not.toHaveBeenCalled();
    expect(database.$queryRaw).not.toHaveBeenCalled();
    expect(database.$executeRaw).not.toHaveBeenCalled();

    await app.close();
    expect(redis.disconnect).toHaveBeenCalledTimes(1);
    expect(database.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('fails configuration when provider dispatch is requested without credentials', async () => {
    vi.stubEnv('AT_VOICE_PROVIDER', 'true');
    vi.stubEnv('AT_USERNAME', '');
    vi.stubEnv('AT_API_KEY', '');
    vi.stubEnv('AT_VOICE_NUMBER', '');
    vi.stubEnv('AT_ENVIRONMENT', '');

    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE_CLIENT)
      .useValue({ $disconnect: vi.fn(async () => undefined) })
      .overrideProvider(REDIS_CLIENT)
      .useValue({ disconnect: vi.fn() })
      .overrideProvider(WorkerReadinessService)
      .useValue({ onApplicationBootstrap: vi.fn(), onModuleDestroy: vi.fn() })
      .overrideProvider(QueueMetricsService)
      .useValue({ initialize: vi.fn(async () => undefined), collect: vi.fn(async () => []) });

    await expect(builder.compile()).rejects.toThrow(
      'AT_VOICE_PROVIDER=true requires AT_USERNAME, AT_API_KEY, AT_VOICE_NUMBER and AT_ENVIRONMENT.',
    );
  });

  it('boots with runtime config enabled but emergency stop active (execution disabled) without resolving provider', async () => {
    vi.stubEnv('CAMPAIGN_EXECUTION_MODE', 'disabled');
    vi.stubEnv('VOICE_RUNTIME_CONFIG_ENABLED', 'true');
    vi.stubEnv('VOICE_PROVIDER_ENVIRONMENT', 'PRODUCTION');
    vi.stubEnv('VOICE_PRODUCTION_ACTIVATION_AUTHORIZED', 'true');
    vi.stubEnv('VOICE_EMERGENCY_STOP', 'true');
    vi.stubEnv('VOICE_CREDENTIAL_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));

    const database = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(async () => 1),
      $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(database)),
      $disconnect: vi.fn(async () => undefined),
    };
    const redis = {
      ping: vi.fn(async () => 'PONG'),
      disconnect: vi.fn(),
      duplicate: vi.fn(),
    };
    const callInitiation = { initiate: vi.fn(async () => ({ status: 'initiated' })) };

    const testingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE_CLIENT)
      .useValue(database)
      .overrideProvider(REDIS_CLIENT)
      .useValue(redis)
      .overrideProvider(WorkerReadinessService)
      .useValue({ onApplicationBootstrap: vi.fn(), onModuleDestroy: vi.fn() })
      .overrideProvider(QueueMetricsService)
      .useValue({ initialize: vi.fn(async () => undefined), collect: vi.fn(async () => []) })
      .overrideProvider(CampaignCallInitiationService)
      .useValue(callInitiation)
      .compile();

    const app = testingModule;
    await expect(app.init()).resolves.toBeDefined();

    expect(bullmq.workers).toEqual([]);
    expect(bullmq.queues).toEqual([]);
    expect(app.get(VOICE_RUNTIME_CONFIG_ENABLED, { strict: false })).toBe(true);
    expect(app.get(VOICE_EMERGENCY_STOP, { strict: false })).toBe(true);

    // No provider DB read / no outbound dispatch at boot; outbound fails closed later.
    expect(database.$queryRaw).not.toHaveBeenCalled();
    expect(callInitiation.initiate).not.toHaveBeenCalled();

    const port = app.get(VOICE_PORT, { strict: false }) as { initiateCall: (input: unknown) => Promise<unknown> };
    await expect(
      port.initiateCall({ to: '+256700000000', callId: 'attempt-1', organizationId: 'org', idempotencyKey: 'k' }),
    ).rejects.toMatchObject({ name: 'VoiceRuntimeUnavailableError', reason: 'emergency_stop_active' });

    expect(callInitiation.initiate).not.toHaveBeenCalled();
    await app.close();
    expect(redis.disconnect).toHaveBeenCalledTimes(1);
    expect(database.$disconnect).toHaveBeenCalledTimes(1);
  });

  it('does not crash boot when the stored-configuration key is malformed but the gate is off', async () => {
    vi.stubEnv('VOICE_CREDENTIAL_ENCRYPTION_KEY', 'definitely-not-a-32-byte-key');

    const database = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(async () => 1),
      $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(database)),
      $disconnect: vi.fn(async () => undefined),
    };
    const redis = {
      ping: vi.fn(async () => 'PONG'),
      disconnect: vi.fn(),
      duplicate: vi.fn(),
    };

    const testingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE_CLIENT)
      .useValue(database)
      .overrideProvider(REDIS_CLIENT)
      .useValue(redis)
      .overrideProvider(WorkerReadinessService)
      .useValue({ onApplicationBootstrap: vi.fn(), onModuleDestroy: vi.fn() })
      .overrideProvider(QueueMetricsService)
      .useValue({ initialize: vi.fn(async () => undefined), collect: vi.fn(async () => []) })
      .overrideProvider(CampaignCallInitiationService)
      .useValue({ initiate: vi.fn(async () => ({ status: 'initiated' })) })
      .compile();

    const app = testingModule;
    await app.init();

    expect(app.get(VOICE_CREDENTIAL_KEY, { strict: false })).toBeNull();
    expect(app.get(VOICE_RUNTIME_CONFIG_ENABLED, { strict: false })).toBe(false);
    expect(app.get(VOICE_PORT, { strict: false })).toBeInstanceOf(FakeVoiceAdapter);
    expect(database.$queryRaw).not.toHaveBeenCalled();
    expect(bullmq.workers).toEqual([]);

    await app.close();
    expect(redis.disconnect).toHaveBeenCalledTimes(1);
    expect(database.$disconnect).toHaveBeenCalledTimes(1);
  });
});

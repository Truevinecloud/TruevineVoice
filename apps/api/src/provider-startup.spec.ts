import { Test, type TestingModule } from '@nestjs/testing';
import { VOICE_CREDENTIAL_KEY, CallbackReceipts } from '@truevine/telephony';
import { describe, expect, it, vi } from 'vitest';

import { AppModule } from './app.module.js';
import {
  VoiceProvidersService,
  VOICE_CREDENTIAL_KEY_PREVIOUS,
  VOICE_EMERGENCY_STOP,
  VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
} from './voice-providers/voice-providers.service.js';
import { SMS_PORT } from './sms/sms-tokens.js';
import { DATABASE_CLIENT, REDIS_CLIENT, VOICE_TARIFF_STORE } from './tokens.js';
import { AUTH_STORE } from './auth/tokens.js';
import { PAYMENT_CREDENTIAL_CIPHER, PAYMENT_PROVIDER_STORE } from './payments/tokens.js';
import { PAYMENT_INTENT_STORE } from './payments/payment-intents.tokens.js';
import { CAMPAIGN_SETTLEMENT } from './campaigns/tokens.js';
import { FakePaymentProviderStore } from '../test/fakes/payment-providers.fakes.js';
import { FakePaymentIntentStore } from '../test/fakes/payment-intents.fakes.js';
import { FakeCipher } from '../test/fakes/cipher.fakes.js';
import { VoiceTariffService } from './pricing/voice-tariff.service.js';

const MANAGED_ENV = [
  'NODE_ENV',
  'DATABASE_URL',
  'REDIS_URL',
  'WEB_PUBLIC_URL',
  'PAYMENT_CREDENTIAL_ENCRYPTION_KEY',
  'EMAIL_TRANSPORT',
  'AT_CALLBACK_API_KEY',
  'VOICE_CREDENTIAL_ENCRYPTION_KEY',
  'VOICE_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS',
  'VOICE_PRODUCTION_ACTIVATION_AUTHORIZED',
  'VOICE_EMERGENCY_STOP',
  'W504_SMS_FALLBACK_ENABLED',
  'W504_SMS_BILLING_AUTHORIZED',
  'W502_SYNTHETIC_PAYMENTS_ENABLED',
  'W502_SYNTHETIC_VERIFICATION_KEY',
  'EXPECTED_DATABASE_NAME',
  'AUDIO_STORAGE_BACKEND',
  'AUDIO_STORAGE_BUCKET',
  'AUDIO_STORAGE_REGION',
  'AUDIO_TTS_REGION',
] as const;

function setEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

describe('API startup with all commercial providers disabled', () => {
  let originalEnv: Map<string, string | undefined> = new Map();

  function useProductionEnvironmentWithoutProviderCredentials(): void {
    originalEnv = new Map(MANAGED_ENV.map((key) => [key, process.env[key]]));
    for (const key of MANAGED_ENV) setEnv(key, undefined);
    setEnv('NODE_ENV', 'production');
    setEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:1/startup_test');
    setEnv('REDIS_URL', 'redis://127.0.0.1:1');
    setEnv('WEB_PUBLIC_URL', 'https://app.example.test');
    setEnv('EMAIL_TRANSPORT', 'none');
    // Existing payment-credential configuration is a separate, already-wired
    // production prerequisite. This deterministic test-only key is never used
    // to store or encrypt a real credential.
    setEnv('PAYMENT_CREDENTIAL_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
  }

  function restoreEnvironment(): void {
    for (const [key, value] of originalEnv ?? []) setEnv(key, value);
  }

  it('builds and initializes AppModule without provider keys or outbound requests', async () => {
    useProductionEnvironmentWithoutProviderCredentials();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const database = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(async () => 1),
      $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(database)),
      $disconnect: vi.fn(async () => undefined),
    };
    const redis = { disconnect: vi.fn() };
    const tariffStore = {
      findApprovedTariff: vi.fn(async () => null),
      findWalletBalance: vi.fn(async () => 0n),
      findSpendingCap: vi.fn(async () => null),
    };
    const tariffService = {
      findApprovedTariff: vi.fn(async () => null),
      listTariffs: vi.fn(async () => []),
      createTariff: vi.fn(async () => ({ id: 'mock-tariff' })),
      updateTariffStatus: vi.fn(async () => {}),
      estimateCampaignCost: vi.fn(() => ({ amountMinor: 0n, currency: 'UGX' })),
    };
    let moduleRef: TestingModule | undefined;
    const fakeProviderStore = new FakePaymentProviderStore();
    const fakeIntentStore = new FakePaymentIntentStore();

    try {
      moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(DATABASE_CLIENT)
        .useValue(database)
        .overrideProvider(REDIS_CLIENT)
        .useValue(redis)
        .overrideProvider(PAYMENT_INTENT_STORE)
        .useValue(fakeIntentStore)
        .overrideProvider(PAYMENT_PROVIDER_STORE)
        .useValue(fakeProviderStore)
        .overrideProvider(PAYMENT_CREDENTIAL_CIPHER)
        .useValue(new FakeCipher())
        .overrideProvider(VOICE_TARIFF_STORE)
        .useValue(tariffStore)
        .overrideProvider(VoiceTariffService)
        .useValue(tariffService)
        .overrideProvider(CallbackReceipts)
        .useValue({
          receive: vi.fn().mockResolvedValue(undefined),
          receiveSynthetic: vi.fn().mockResolvedValue(undefined),
        })
        .overrideProvider(CAMPAIGN_SETTLEMENT)
        .useValue({
          recordSettlement: vi.fn().mockResolvedValue(undefined),
          recordFailure: vi.fn().mockResolvedValue(undefined),
        })
        .overrideProvider(AUTH_STORE)
        .useValue({
          findUserById: vi.fn().mockResolvedValue(null),
          findUserByEmail: vi.fn().mockResolvedValue(null),
          createUser: vi.fn().mockResolvedValue({}),
          updateUser: vi.fn().mockResolvedValue({}),
          deleteUser: vi.fn().mockResolvedValue(undefined),
        })
        .compile();

      await moduleRef.init();

      expect(moduleRef.get<Buffer | null>(VOICE_CREDENTIAL_KEY, { strict: false })).toBeNull();
      expect(moduleRef.get<Buffer | null>(VOICE_CREDENTIAL_KEY_PREVIOUS, { strict: false })).toBeNull();
      expect(moduleRef.get<boolean>(VOICE_PRODUCTION_ACTIVATION_AUTHORIZED, { strict: false })).toBe(false);
      expect(moduleRef.get<boolean>(VOICE_EMERGENCY_STOP, { strict: false })).toBe(false);
      expect(moduleRef.get<string | null>('AT_CALLBACK_API_KEY', { strict: false })).toBeNull();
      expect(moduleRef.get(VoiceProvidersService, { strict: false })).toBeInstanceOf(
        VoiceProvidersService,
      );

      const smsPort = moduleRef.get<{
        readonly provider: string;
        send(request: unknown): Promise<unknown>;
      }>(SMS_PORT, { strict: false });
      expect(smsPort.provider).toBe('UNKNOWN');
      await expect(
        smsPort.send({
          to: '+256700000000',
          body: 'test-only',
          idempotencyKey: 'test-only-key',
          organizationId: 'org',
          campaignId: 'campaign',
          recipientId: 'recipient',
        }),
      ).rejects.toThrow('sms_provider_unavailable');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await moduleRef?.close();
      vi.restoreAllMocks();
      restoreEnvironment();
    }
  });
});

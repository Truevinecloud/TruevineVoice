import {
  AfricaTalkingVoiceAdapter,
  encryptVoiceCredential,
  type VoiceEnvironment,
} from '@truevine/telephony';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  loadVoiceEmergencyStop,
  loadVoiceProductionActivationAuthorized,
  loadVoiceRuntimeConfigEnabled,
  loadVoiceRuntimeEnvironment,
} from './voice-runtime.config.js';
import {
  VoiceRuntimeService,
  VoiceRuntimeUnavailableError,
  type VoiceRuntimeUnavailableReason,
} from './voice-runtime.service.js';

const KEY = Buffer.alloc(32, 11);
const STORED_API_KEY = 'stored-api-key-DO-NOT-LOG-7b2e';
const ENV_API_KEY = 'process-env-key-DO-NOT-USE-4a1c';
const VOICE_NUMBER = '+256700000111';
const CHECKED_AT = new Date('2026-11-20T12:00:00.000Z');

type StoredRow = Record<string, unknown>;

interface ServiceOptions {
  readonly key?: Buffer | null;
  readonly enabled?: boolean;
  readonly environment?: VoiceEnvironment;
  readonly productionAuthorized?: boolean;
  readonly emergencyStop?: boolean;
}

class FakeDatabase {
  row: StoredRow | undefined;
  failure: Error | null = null;
  readonly queries: string[] = [];
  readonly values: unknown[][] = [];

  async $queryRaw<T>(
    strings: TemplateStringsArray,
    ...values: readonly unknown[]
  ): Promise<T> {
    this.queries.push(strings.join(' '));
    this.values.push([...values]);
    if (this.failure) throw this.failure;
    return (this.row ? [this.row] : []) as T;
  }

  // The injected client is a PrismaClient in production. The fake keeps the
  // whole lifecycle surface even though the reader only needs $queryRaw.
  async $executeRaw(): Promise<number> {
    return 1;
  }

  async $transaction<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
    return work(this);
  }

  async $disconnect(): Promise<void> {
    return undefined;
  }
}

function cipher(environment: VoiceEnvironment, value = STORED_API_KEY): string {
  return encryptVoiceCredential(KEY, environment, value);
}

function storedRow(overrides: StoredRow = {}): StoredRow {
  return {
    environment: 'SANDBOX',
    username: 'sandbox',
    voiceNumber: VOICE_NUMBER,
    ciphertext: cipher('SANDBOX'),
    enabled: true,
    checkedAt: CHECKED_AT,
    checkResult: 'verified',
    ...overrides,
  };
}

function syntheticCallResponse(): Response {
  return {
    status: 201,
    text: async () => '',
    json: async () => ({
      entries: [
        {
          status: 'Queued',
          sessionId: 'synthetic-session-id',
          phoneNumber: VOICE_NUMBER,
        },
      ],
    }),
  } as unknown as Response;
}

function createService(db: FakeDatabase, options: ServiceOptions = {}) {
  const fetchMock = vi.fn(
    async (
      _input: Parameters<typeof fetch>[0],
      _init?: Parameters<typeof fetch>[1],
    ): Promise<Response> => syntheticCallResponse(),
  );
  const key = options.key === undefined ? KEY : options.key;
  const service = new VoiceRuntimeService(
    db as never,
    key,
    options.enabled ?? true,
    options.environment ?? 'SANDBOX',
    options.productionAuthorized ?? false,
    options.emergencyStop ?? false,
    fetchMock as unknown as typeof fetch,
  );
  return { service, fetchMock };
}

async function expectFailure(
  db: FakeDatabase,
  options: ServiceOptions,
  reason: VoiceRuntimeUnavailableReason,
  extraSecrets: readonly string[] = [],
): Promise<void> {
  const { service, fetchMock } = createService(db, options);

  expect(await service.readiness()).toEqual({ ready: false, reason });

  let caught: unknown;
  try {
    await service.requireAdapter();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(VoiceRuntimeUnavailableError);
  const error = caught as VoiceRuntimeUnavailableError;
  expect(error.reason).toBe(reason);
  expect(fetchMock).not.toHaveBeenCalled();

  const ciphertext = db.row?.['ciphertext'];
  const secrets = [
    STORED_API_KEY,
    ENV_API_KEY,
    ...extraSecrets,
    ...(typeof ciphertext === 'string' ? [ciphertext] : []),
  ];
  const diagnostic = JSON.stringify({ message: error.message, reason: error.reason });
  for (const secret of secrets) expect(diagnostic).not.toContain(secret);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('stored voice-provider runtime reader', () => {
  it('resolves a verified enabled sandbox row without any provider request', async () => {
    vi.stubEnv('AT_API_KEY', ENV_API_KEY);
    const db = new FakeDatabase();
    db.row = storedRow();
    const { service, fetchMock } = createService(db);

    expect(await service.readiness()).toEqual({ ready: true, reason: null });
    expect(await service.requireAdapter()).toBeInstanceOf(AfricaTalkingVoiceAdapter);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.values[0]).toEqual(['SANDBOX']);
    expect(db.queries[0]).toContain('FROM voice_provider_configurations');
  });

  it('uses only the decrypted stored credential, never AT_API_KEY from the environment', async () => {
    vi.stubEnv('AT_API_KEY', ENV_API_KEY);
    const db = new FakeDatabase();
    db.row = storedRow();
    const { service, fetchMock } = createService(db);
    const adapter = await service.requireAdapter();

    expect(fetchMock).not.toHaveBeenCalled();

    await adapter.initiateCall({
      to: '+256700000222' as never,
      callId: 'synthetic-call',
      organizationId: 'synthetic-organization',
      idempotencyKey: 'synthetic-idempotency-key' as never,
    });

    const init = fetchMock.mock.calls[0]?.[1];
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.['apikey']).toBe(STORED_API_KEY);
    expect(JSON.stringify(init ?? {})).not.toContain(ENV_API_KEY);
  });

  const failures: ReadonlyArray<{
    readonly name: string;
    readonly reason: VoiceRuntimeUnavailableReason;
    readonly row?: StoredRow;
    readonly omitRow?: boolean;
    readonly options?: ServiceOptions;
    readonly extraSecrets?: readonly string[];
  }> = [
    {
      name: 'the runtime gate is off',
      reason: 'runtime_disabled',
      options: { enabled: false },
    },
    {
      name: 'the encryption key is missing',
      reason: 'encryption_key_unavailable',
      row: storedRow(),
      options: { key: null },
    },
    { name: 'no row exists', reason: 'configuration_missing', omitRow: true },
    {
      name: 'the row is disabled',
      reason: 'configuration_disabled',
      row: storedRow({ enabled: false }),
    },
    {
      name: 'verification is not verified',
      reason: 'verification_missing',
      row: storedRow({ checkResult: 'unavailable' }),
    },
    {
      name: 'the verification timestamp is missing',
      reason: 'verification_missing',
      row: storedRow({ checkedAt: null }),
    },
    {
      name: 'the voice number is missing',
      reason: 'voice_number_invalid',
      row: storedRow({ voiceNumber: '' }),
    },
    {
      name: 'the voice number is not E.164',
      reason: 'voice_number_invalid',
      row: storedRow({ voiceNumber: '256700000111' }),
    },
    {
      name: 'the username is missing',
      reason: 'configuration_incomplete',
      row: storedRow({ username: '' }),
    },
    {
      name: 'ciphertext was encrypted for the wrong environment',
      reason: 'credential_decryption_failed',
      row: storedRow({ ciphertext: cipher('PRODUCTION') }),
    },
    {
      name: 'the database read fails',
      reason: 'configuration_read_failed',
      row: storedRow(),
      extraSecrets: ['database-password-leaked-secret'],
    },
  ];

  it.each(failures)('fails closed when $name', async (testCase) => {
    const db = new FakeDatabase();
    if (!testCase.omitRow) db.row = testCase.row ?? storedRow();
    if (testCase.extraSecrets) {
      db.failure = new Error(`connection failed: ${testCase.extraSecrets.join(',')}`);
    }
    await expectFailure(
      db,
      testCase.options ?? {},
      testCase.reason,
      testCase.extraSecrets ?? [],
    );
  });

  it('fails closed when emergency stop is active', async () => {
    const db = new FakeDatabase();
    db.row = storedRow();
    await expectFailure(db, { emergencyStop: true }, 'emergency_stop_active');
  });

  it('fails closed for production without explicit activation authorization', async () => {
    const db = new FakeDatabase();
    db.row = storedRow({
      environment: 'PRODUCTION',
      voiceNumber: VOICE_NUMBER,
      ciphertext: cipher('PRODUCTION'),
    });

    await expectFailure(db, { environment: 'PRODUCTION' }, 'production_activation_unauthorized');
    expect(db.queries).toHaveLength(0);
  });

  it('resolves an authorized production row with the production ciphertext', async () => {
    const db = new FakeDatabase();
    db.row = storedRow({
      environment: 'PRODUCTION',
      ciphertext: cipher('PRODUCTION'),
    });
    const { service, fetchMock } = createService(db, {
      environment: 'PRODUCTION',
      productionAuthorized: true,
    });

    expect(await service.readiness()).toEqual({ ready: true, reason: null });
    expect(await service.requireAdapter()).toBeInstanceOf(AfricaTalkingVoiceAdapter);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.values[0]).toEqual(['PRODUCTION']);
  });

  it('never resolves a sandbox row as production', async () => {
    const db = new FakeDatabase();
    const sandboxCiphertext = cipher('SANDBOX');

    db.row = storedRow({ environment: 'SANDBOX', ciphertext: sandboxCiphertext });
    await expectFailure(
      db,
      { environment: 'PRODUCTION', productionAuthorized: true },
      'environment_mismatch',
    );

    // Even a mislabelled row cannot pass the environment-bound AAD check.
    db.row = storedRow({ environment: 'PRODUCTION', ciphertext: sandboxCiphertext });
    await expectFailure(
      db,
      { environment: 'PRODUCTION', productionAuthorized: true },
      'credential_decryption_failed',
    );
  });
});

describe('worker runtime gate resolvers', () => {
  it('stays inert when the runtime gate is off', () => {
    expect(loadVoiceRuntimeConfigEnabled({})).toBe(false);
    expect(loadVoiceRuntimeEnvironment({})).toBe('SANDBOX');
    expect(loadVoiceRuntimeEnvironment({ VOICE_PROVIDER_ENVIRONMENT: 'invalid' })).toBe(
      'SANDBOX',
    );
    expect(loadVoiceProductionActivationAuthorized({})).toBe(false);
    expect(loadVoiceEmergencyStop({})).toBe(false);
  });

  it('requires an exact environment once stored configuration is enabled', () => {
    expect(
      loadVoiceRuntimeEnvironment({
        VOICE_RUNTIME_CONFIG_ENABLED: 'true',
        VOICE_PROVIDER_ENVIRONMENT: 'PRODUCTION',
      }),
    ).toBe('PRODUCTION');
    expect(() =>
      loadVoiceRuntimeEnvironment({ VOICE_RUNTIME_CONFIG_ENABLED: 'true' }),
    ).toThrow(
      'VOICE_PROVIDER_ENVIRONMENT must be SANDBOX or PRODUCTION when VOICE_RUNTIME_CONFIG_ENABLED=true.',
    );
    expect(() =>
      loadVoiceRuntimeEnvironment({
        VOICE_RUNTIME_CONFIG_ENABLED: 'true',
        VOICE_PROVIDER_ENVIRONMENT: 'sandbox',
      }),
    ).toThrow();
  });

  it('uses the same gate names as the API', () => {
    expect(
      loadVoiceProductionActivationAuthorized({
        VOICE_PRODUCTION_ACTIVATION_AUTHORIZED: 'true',
      }),
    ).toBe(true);
    expect(loadVoiceEmergencyStop({ VOICE_EMERGENCY_STOP: 'true' })).toBe(true);
    expect(loadVoiceEmergencyStop({ VOICE_EMERGENCY_STOP: 'TRUE' })).toBe(false);
  });
});

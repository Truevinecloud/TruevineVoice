import { canActAsPlatform, PLATFORM_ROLES } from '@truevine/auth';
import {
  decryptVoiceCredential,
  encryptVoiceCredential,
  type VoiceEnvironment,
} from '@truevine/telephony';
import { isKnownAuditAction } from '@truevine/auth';
import { describe, expect, it, vi } from 'vitest';

import { VoiceProvidersService } from './voice-providers.service.js';

const key = Buffer.alloc(32, 1);
const previousKey = Buffer.alloc(32, 2);
const OTHER_KEY = Buffer.alloc(32, 9);
const ACTIVATION = { authorization: 'PLATFORM_OWNER_ACTIVATION' } as const;

interface Row {
  environment: VoiceEnvironment;
  username: string;
  voiceNumber: string;
  ciphertext: string;
  enabled: boolean;
  checkedAt: Date | null;
  checkResult: 'verified' | 'rejected' | 'unavailable' | null;
  version: number;
}

interface FixtureOptions {
  environment?: VoiceEnvironment;
  row?: Row | null;
  key?: Buffer | null;
  previousKey?: Buffer | null;
  productionAuthorized?: boolean;
  emergencyStop?: boolean;
  history?: readonly unknown[];
}

function row(overrides: Partial<Row> = {}): Row {
  const environment = overrides.environment ?? 'SANDBOX';
  return {
    environment,
    username: environment === 'SANDBOX' ? 'sandbox' : 'prodapp',
    voiceNumber: '+256700000000',
    ciphertext: encryptVoiceCredential(key, environment, 'example-api-key'),
    enabled: false,
    checkedAt: new Date('2026-11-29T06:00:00.000Z'),
    checkResult: 'verified',
    version: 1,
    ...overrides,
  };
}

function fixture(options: FixtureOptions = {}) {
  const environment = options.environment ?? 'SANDBOX';
  const current = options.row === undefined ? row({ environment }) : options.row;
  const audit = vi.fn(async (_args: unknown) => undefined);
  const findMany = vi.fn(async (_args: unknown) => options.history ?? []);
  const write = vi.fn(async () => 1);
  const query = vi.fn(async () => (current ? [current] : []));
  const request = vi.fn<typeof fetch>();
  const service = new VoiceProvidersService(
    {
      $queryRaw: query,
      $transaction: async (work: (tx: unknown) => Promise<unknown>) =>
        work({ $executeRaw: write, identityAuditEvent: { create: audit } }),
      identityAuditEvent: { create: audit, findMany },
      $disconnect: async () => undefined,
    } as unknown as ConstructorParameters<typeof VoiceProvidersService>[0],
    options.key === undefined ? key : options.key,
    options.previousKey === undefined ? previousKey : options.previousKey,
    options.productionAuthorized ?? false,
    options.emergencyStop ?? false,
    request,
  );
  return { service, request, write, audit, findMany, query, current };
}

describe('Voice provider configuration', () => {
  it('uses an existing Platform Owner-only permission', () => {
    expect(PLATFORM_ROLES.filter((role) => canActAsPlatform(role, 'platform:technical:write')))
      .toEqual(['PLATFORM_OWNER']);
  });

  it('uses the shared, environment-scoped authenticated encryption primitives', () => {
    const ciphertext = encryptVoiceCredential(key, 'SANDBOX', 'example-api-key');
    expect(ciphertext).not.toContain('example-api-key');
    expect(decryptVoiceCredential(key, 'SANDBOX', ciphertext)).toBe('example-api-key');
    expect(() => decryptVoiceCredential(key, 'PRODUCTION', ciphertext)).toThrow();
  });

  it('returns separate environments without ciphertext or the key', async () => {
    const { service, current } = fixture();
    const list = await service.list();
    expect(list).toMatchObject([
      { environment: 'SANDBOX', keyPresent: true, voiceReady: false },
      { environment: 'PRODUCTION', keyPresent: false, voiceReady: false },
    ]);
    expect(list[0]?.readiness).toMatchObject({ configured: true, ready: false });
    expect(JSON.stringify(list)).not.toContain(current!.ciphertext);
    expect(JSON.stringify(list)).not.toContain(key.toString('base64'));
  });

  it('invalidates verification and deactivates on replacement, with a sanitized audit', async () => {
    const { service, audit } = fixture();
    expect(await service.save('actor', 'SANDBOX', {
      username: 'sandbox', voiceNumber: '+256700000000', apiKey: 'replacement-secret',
    })).toMatchObject({ enabled: false, checkResult: null, keyPresent: true, version: 2 });
    expect(audit).toHaveBeenCalledOnce();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'platform.voice_provider.configured' }),
    }));
    expect(JSON.stringify(audit.mock.calls)).not.toContain('replacement-secret');
  });

  it('allows sandbox credential-only configuration without a voice number', async () => {
    const { service } = fixture();
    expect(await service.save('actor', 'SANDBOX', {
      username: 'sandbox', voiceNumber: '', apiKey: 'sandbox-secret',
    })).toMatchObject({ environment: 'SANDBOX', keyPresent: true, enabled: false });
  });

  it('still requires a provider-issued voice number in production', async () => {
    const { service } = fixture();
    await expect(service.save('actor', 'PRODUCTION', {
      username: 'prodapp', voiceNumber: '', apiKey: 'production-secret',
    })).rejects.toMatchObject({ status: 400 });
  });

  it('tests credentials through documented Application Data and leaves voice readiness false', async () => {
    const { service, request } = fixture();
    request.mockResolvedValue(Response.json({ userData: { balance: 'UGX 0' } }));
    expect(await service.testConnection('actor', 'SANDBOX')).toMatchObject({
      checkResult: 'verified', voiceReady: false,
    });
    expect(String(request.mock.calls[0]?.[0]))
      .toBe('https://api.sandbox.africastalking.com/version1/user?username=sandbox');
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      headers: { accept: 'application/json', apiKey: 'example-api-key' },
      redirect: 'error',
    });
  });

  it('still accepts legacy UserData response casing', async () => {
    const { service, request } = fixture();
    request.mockResolvedValue(Response.json({ UserData: { balance: 'UGX 0' } }));
    expect(await service.testConnection('actor', 'SANDBOX')).toMatchObject({
      checkResult: 'verified', voiceReady: false,
    });
  });
});

describe('Platform Owner activation governance', () => {
  it.each([
    { enabled: true },
    { enabled: false },
    { enabled: true, authorization: 'YES' },
    { enabled: true, authorization: 'PLATFORM_OWNER_ACTIVATION', extra: true },
  ])('rejects implicit or malformed activation body %j', async (body) => {
    const { service, audit, request } = fixture();
    await expect(service.activate('actor', 'SANDBOX', body)).rejects.toMatchObject({ status: 400 });
    expect(audit).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('enables and disables only with the explicit Platform Owner authorization', async () => {
    const { service, audit, request } = fixture();
    expect(await service.activate('actor', 'SANDBOX', {
      enabled: true, ...ACTIVATION,
    })).toMatchObject({ enabled: true, voiceReady: true });
    expect(await service.activate('actor', 'SANDBOX', {
      enabled: false, ...ACTIVATION,
    })).toMatchObject({ enabled: false, voiceReady: false });
    expect(audit.mock.calls.map(([call]) => (call as { data: { action: string } }).data.action))
      .toEqual(['platform.voice_provider.activated', 'platform.voice_provider.deactivated']);
    expect(JSON.stringify(audit.mock.calls)).not.toContain('example-api-key');
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ['no stored configuration', { row: null }],
    ['rejected verification', { row: row({ checkResult: 'rejected' }) }],
    ['missing verification time', { row: row({ checkedAt: null }) }],
    ['empty voice number', { row: row({ voiceNumber: '' }) }],
    ['non-E.164 voice number', { row: row({ voiceNumber: '+256 700 000000' }) }],
    [
      'ciphertext outside the current key and environment',
      { row: row({ ciphertext: encryptVoiceCredential(OTHER_KEY, 'SANDBOX', 'example-api-key') }) },
    ],
    ['missing encryption key', { key: null }],
  ])('refuses activation with %s', async (_label, options) => {
    const { service, audit } = fixture(options as FixtureOptions);
    await expect(service.activate('actor', 'SANDBOX', {
      enabled: true, ...ACTIVATION,
    })).rejects.toMatchObject({ status: expect.any(Number) });
    expect(audit).not.toHaveBeenCalled();
  });

  it('refuses production activation unless the injected gate is exactly enabled', async () => {
    const productionRow = row({ environment: 'PRODUCTION', username: 'prodapp' });
    const denied = fixture({
      environment: 'PRODUCTION', row: productionRow, productionAuthorized: false,
    });
    await expect(denied.service.activate('actor', 'PRODUCTION', {
      enabled: true, ...ACTIVATION,
    })).rejects.toMatchObject({ status: 503 });
    expect(denied.request).not.toHaveBeenCalled();

    const allowed = fixture({
      environment: 'PRODUCTION', row: productionRow, productionAuthorized: true,
    });
    expect(await allowed.service.activate('actor', 'PRODUCTION', {
      enabled: true, ...ACTIVATION,
    })).toMatchObject({ enabled: true, voiceReady: true });
  });

  it('blocks activation and readiness under the emergency stop but still permits deactivation', async () => {
    const active = fixture({ emergencyStop: true, row: row({ enabled: true }) });
    await expect(active.service.activate('actor', 'SANDBOX', {
      enabled: true, ...ACTIVATION,
    })).rejects.toMatchObject({ status: 503 });
    expect((await active.service.readiness('SANDBOX')).reasons).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'EMERGENCY_STOP' })]),
    );
    expect((await active.service.list())[0]?.voiceReady).toBe(false);
    expect(await active.service.activate('actor', 'SANDBOX', {
      enabled: false, ...ACTIVATION,
    })).toMatchObject({ enabled: false });
    expect(active.request).not.toHaveBeenCalled();
  });

  it('does not record a success when a concurrent update loses the version race', async () => {
    const { service, request, write, audit } = fixture();
    write.mockResolvedValueOnce(0);
    await expect(service.activate('actor', 'SANDBOX', {
      enabled: true, ...ACTIVATION,
    })).rejects.toMatchObject({ status: 409 });
    expect(audit).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not return success when the mandatory audit insert fails', async () => {
    const { service, audit, write } = fixture();
    audit.mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(service.activate('actor', 'SANDBOX', {
      enabled: false, ...ACTIVATION,
    })).rejects.toThrow('audit unavailable');
    expect(write).toHaveBeenCalledOnce();
  });
});

describe('Credential rotation and re-encryption', () => {
  it.each([undefined, {}, { apiKey: 'ok', extra: true }, { apiKey: '' }])(
    'rejects malformed rotation body %j',
    async (body) => {
      const { service, audit } = fixture();
      await expect(service.rotate('actor', 'SANDBOX', body)).rejects.toMatchObject({ status: 400 });
      expect(audit).not.toHaveBeenCalled();
    },
  );

  it('rotates one environment, clears verification, increments version and never returns the key', async () => {
    const { service, audit, request } = fixture();
    const result = await service.rotate('actor', 'SANDBOX', { apiKey: 'rotated-secret' });
    expect(result).toMatchObject({
      environment: 'SANDBOX', enabled: false, checkResult: null, checkedAt: null, version: 2,
    });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'platform.voice_provider.credentials_rotated',
        metadata: expect.objectContaining({ environment: 'SANDBOX', reason: 'credential_rotation' }),
      }),
    }));
    expect(JSON.stringify(result)).not.toContain('rotated-secret');
    expect(JSON.stringify(audit.mock.calls)).not.toContain('rotated-secret');
    expect(request).not.toHaveBeenCalled();
  });

  it('re-encrypts with no secret in the body and records only a key fingerprint', async () => {
    const stored = encryptVoiceCredential(previousKey, 'SANDBOX', 'legacy-api-key');
    const { service, audit, request } = fixture({ row: row({ ciphertext: stored }) });
    const result = await service.reencrypt('actor', 'SANDBOX', {});
    expect(result).toMatchObject({ environment: 'SANDBOX', version: 1, enabled: false });
    expect(JSON.stringify(result)).not.toContain('legacy-api-key');
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'platform.voice_provider.credentials_reencrypted',
        metadata: expect.objectContaining({
          environment: 'SANDBOX',
          keyFingerprint: expect.stringMatching(/^[0-9a-f]{8}$/),
        }),
      }),
    }));
    expect(JSON.stringify(audit.mock.calls)).not.toContain('legacy-api-key');
    expect(JSON.stringify(audit.mock.calls)).not.toContain(previousKey.toString('base64'));
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects a secret in the re-encryption body', async () => {
    const { service, audit } = fixture();
    await expect(service.reencrypt('actor', 'SANDBOX', { apiKey: 'must-not-accept' }))
      .rejects.toMatchObject({ status: 400 });
    expect(audit).not.toHaveBeenCalled();
  });

  it('fails closed when the previous key is absent or the keys are identical', async () => {
    const absent = fixture({ previousKey: null });
    await expect(absent.service.reencrypt('actor', 'SANDBOX', {}))
      .rejects.toMatchObject({ status: 503 });

    const identical = fixture({ previousKey: key });
    await expect(identical.service.reencrypt('actor', 'SANDBOX', {}))
      .rejects.toMatchObject({ status: 409 });
    expect(identical.request).not.toHaveBeenCalled();
  });

  it('refuses re-encryption when the previous key cannot decrypt the stored envelope', async () => {
    const { service } = fixture({
      row: row({ ciphertext: encryptVoiceCredential(OTHER_KEY, 'SANDBOX', 'other-key') }),
    });
    await expect(service.reencrypt('actor', 'SANDBOX', {})).rejects.toMatchObject({ status: 409 });
  });
});

describe('Voice provider readiness and sanitized history', () => {
  it('reports stable reasons for an unconfigured environment', async () => {
    const { service, request } = fixture({ row: null });
    const state = await service.readiness('SANDBOX');
    expect(state).toMatchObject({
      ready: false, configured: false, emergencyStop: false,
    });
    expect(state.reasons.map((item) => item.code)).toContain('NOT_CONFIGURED');
    expect(state.reasons.every((item) => item.message.length > 0)).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ['missing verification', { checkResult: null }, 'NOT_VERIFIED'],
    ['missing verification time', { checkedAt: null }, 'NO_VERIFICATION_TIME'],
    ['invalid voice number', { voiceNumber: '' }, 'VOICE_NUMBER_INVALID'],
    ['disabled', { enabled: false }, 'DISABLED'],
  ])('reports %s as a readiness reason', async (_label, overrides, code) => {
    const { service } = fixture({ row: row(overrides as Partial<Row>) });
    const state = await service.readiness('SANDBOX');
    expect(state.reasons.map((item) => item.code)).toContain(code);
    expect(state.ready).toBe(false);
  });

  it('reports production gate and undecryptable credential reasons', async () => {
    const production = fixture({
      environment: 'PRODUCTION',
      row: row({ environment: 'PRODUCTION', enabled: true, username: 'prodapp' }),
      productionAuthorized: false,
    });
    const state = await production.service.readiness('PRODUCTION');
    expect(state.reasons.map((item) => item.code)).toContain('PRODUCTION_GATE_DISABLED');
    expect(state.ready).toBe(false);

    const broken = fixture({
      row: row({
        enabled: true,
        ciphertext: encryptVoiceCredential(OTHER_KEY, 'SANDBOX', 'wrong-key'),
      }),
    });
    expect((await broken.service.readiness('SANDBOX')).reasons.map((item) => item.code))
      .toContain('CREDENTIAL_UNDECRYPTABLE');
  });

  it('queries identity audit events through Prisma and returns only sanitized fields', async () => {
    const events = [
      {
        occurredAt: new Date('2026-11-29T06:00:00.000Z'),
        actorUserId: 'actor',
        action: 'platform.voice_provider.activated',
        outcome: 'SUCCESS',
        metadata: {
          environment: 'SANDBOX',
          authorizationIntent: 'PLATFORM_OWNER_ACTIVATION',
          apiKey: 'must-not-leak',
          ciphertext: 'ciphertext-must-not-leak',
          before: { enabled: false, verification: null, version: 1, apiKey: 'nested-leak' },
          after: { enabled: true, verification: 'verified', version: 2 },
        },
      },
      {
        occurredAt: new Date('2026-11-29T07:00:00.000Z'),
        actorUserId: 'other',
        action: 'platform.voice_provider.credentials_rotated',
        outcome: 'SUCCESS',
        metadata: { environment: 'PRODUCTION', apiKey: 'other-leak' },
      },
    ];
    const { service, findMany, request } = fixture({ history: events });
    const history = await service.history('SANDBOX');

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        action: { startsWith: 'platform.voice_provider.' },
        metadata: { path: ['environment'], equals: 'SANDBOX' },
      }),
      orderBy: { occurredAt: 'desc' },
    }));
    expect(history).toHaveLength(1);
    expect(Object.keys(history[0]!).sort()).toEqual([
      'action', 'actorUserId', 'metadata', 'occurredAt', 'outcome',
    ]);
    expect(history[0]?.metadata).toEqual({
      environment: 'SANDBOX',
      authorizationIntent: 'PLATFORM_OWNER_ACTIVATION',
      before: { enabled: false, verification: null, version: 1 },
      after: { enabled: true, verification: 'verified', version: 2 },
    });
    expect(JSON.stringify(history)).not.toContain('must-not-leak');
    expect(JSON.stringify(history)).not.toContain('ciphertext-must-not-leak');
    expect(JSON.stringify(history)).not.toContain('nested-leak');
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects invalid environments for readiness and history', async () => {
    const { service } = fixture();
    await expect(service.readiness('STAGING')).rejects.toMatchObject({ status: 400 });
    await expect(service.history('STAGING')).rejects.toMatchObject({ status: 400 });
  });
});


describe('voice provider audit action registration', () => {
  it('registers every dynamically emitted voice-provider audit action', () => {
    for (const action of ['configured', 'activated', 'deactivated', 'credentials_rotated', 'credentials_reencrypted'] as const) {
      expect(isKnownAuditAction(`platform.voice_provider.${action}`)).toBe(true);
    }
  });
});

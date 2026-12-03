import { RequestMethod } from '@nestjs/common';
import { canActAsPlatform, PLATFORM_ROLES } from '@truevine/auth';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import {
  CALLBACK_SOURCES,
  CallbackReceipts,
  VOICE_CREDENTIAL_KEY,
  voiceKeyFromEnv,
} from '@truevine/telephony';
import { describe, expect, it, vi } from 'vitest';

import { AppModule } from './app.module.js';
import {
  AfricaTalkingCallbackController,
  callbackApiKeyFromEnv,
} from './africas-talking-callback/africa-talking-callback.controller.js';
import { AfricaTalkingCallbackModule } from './africas-talking-callback/africa-talking-callback.module.js';
import { CsrfGuard } from './auth/csrf.guard.js';
import { OrganizationGuard, PlatformGuard } from './auth/organization.guard.js';
import { ORGANIZATION_PERMISSION, PLATFORM_PERMISSION } from './auth/permission.decorators.js';
import { SessionGuard } from './auth/session.guard.js';
import { ObservabilityController } from './observability/observability.controller.js';
import { TechnicalModule } from './technical/technical.module.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { SmsFallbackController } from './sms/sms-fallback.controller.js';
import { SmsFallbackModule, smsPortFromEnvironment } from './sms/sms-fallback.module.js';
import { DATABASE_CLIENT } from './tokens.js';
import { CAMPAIGN_SETTLEMENT } from './campaigns/tokens.js';
import { VoiceProvidersController } from './voice-providers/voice-providers.module.js';
import { VoiceProvidersModule } from './voice-providers/voice-providers.module.js';
import {
  VOICE_CREDENTIAL_KEY_PREVIOUS,
  VOICE_EMERGENCY_STOP,
  VOICE_FETCH,
  VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
  VoiceProvidersService,
} from './voice-providers/voice-providers.service.js';

function guardsOf(target: object): readonly unknown[] {
  return (Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as readonly unknown[];
}

describe('fail-closed API provider wiring', () => {
  it('registers only the approved API-side commercial modules', () => {
    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, AppModule) as readonly unknown[];

    expect(imports).toEqual(
      expect.arrayContaining([
        VoiceProvidersModule,
        AfricaTalkingCallbackModule,
        SmsFallbackModule,
        ObservabilityModule,
      ]),
    );
  });

  it('keeps voice provider reads and writes behind platform-owner authorization', () => {
    const routes = [
      'list',
      'readiness',
      'history',
      'save',
      'check',
      'activate',
      'rotate',
      'reencrypt',
    ] as const;
    for (const name of routes) {
      const route = VoiceProvidersController.prototype[name];
      expect(guardsOf(route), name).toEqual(expect.arrayContaining([SessionGuard, PlatformGuard]));
      expect(Reflect.getMetadata(PLATFORM_PERMISSION, route), name).toBe(
        'platform:technical:write',
      );
    }
    for (const name of ['save', 'check', 'activate', 'rotate', 'reencrypt'] as const) {
      expect(guardsOf(VoiceProvidersController.prototype[name]), name).toContain(CsrfGuard);
    }
    // Reads need no CSRF guard, and Platform Owner is the only role with this
    // permission, so activation remains a Platform Owner action.
    for (const name of ['readiness', 'history'] as const) {
      expect(guardsOf(VoiceProvidersController.prototype[name]), name).not.toContain(CsrfGuard);
    }
  });

  it('mounts the new governance routes with their expected methods', () => {
    const expectations = [
      ['readiness', RequestMethod.GET, ':environment/readiness'],
      ['history', RequestMethod.GET, ':environment/history'],
      ['activate', RequestMethod.PUT, ':environment/activation'],
      ['rotate', RequestMethod.PUT, ':environment/rotation'],
      ['reencrypt', RequestMethod.PUT, ':environment/reencryption'],
    ] as const;
    for (const [name, method, path] of expectations) {
      const route = VoiceProvidersController.prototype[name];
      expect(Reflect.getMetadata(METHOD_METADATA, route), name).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, route), name).toBe(path);
    }
  });

  it('wires fail-closed voice credential and activation gate tokens', () => {
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, VoiceProvidersModule) as
      readonly { readonly provide?: unknown; readonly inject?: readonly unknown[] }[] | undefined;
    for (const token of [
      VOICE_CREDENTIAL_KEY,
      VOICE_CREDENTIAL_KEY_PREVIOUS,
      VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
      VOICE_EMERGENCY_STOP,
      VOICE_FETCH,
    ]) {
      expect(
        providers?.some((provider) => provider.provide === token),
        String(token),
      ).toBe(true);
    }
    expect(
      PLATFORM_ROLES.filter((role) => canActAsPlatform(role, 'platform:technical:write')),
    ).toEqual(['PLATFORM_OWNER']);
  });

  it('gives technical diagnostics stored-fact provider readiness', () => {
    const imports = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      TechnicalModule,
    ) as readonly unknown[];
    expect(imports).toContain(VoiceProvidersModule);
  });

  it('keeps SMS fallback behind session, organization scope, terms and CSRF', () => {
    const route = SmsFallbackController.prototype.triggerFallback;
    expect(guardsOf(route)).toEqual(
      expect.arrayContaining([SessionGuard, OrganizationGuard, CsrfGuard]),
    );
    expect(Reflect.getMetadata(ORGANIZATION_PERMISSION, route)).toBe('campaign:update');
  });

  it('keeps metrics read-only behind platform operations authorization', () => {
    expect(guardsOf(ObservabilityController)).toEqual(
      expect.arrayContaining([SessionGuard, PlatformGuard]),
    );
    expect(Reflect.getMetadata(PLATFORM_PERMISSION, ObservabilityController)).toBe(
      'platform:operations:read',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, ObservabilityController.prototype.getMetrics)).toBe(
      RequestMethod.GET,
    );
  });

  it('mounts the callback as an authenticated receipt-only POST', () => {
    const route = AfricaTalkingCallbackController.prototype.receive;
    expect(Reflect.getMetadata(METHOD_METADATA, route)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(PATH_METADATA, route)).toBe('/');
  });

  it('treats missing or weak callback and voice keys as unavailable', () => {
    expect(callbackApiKeyFromEnv(undefined)).toBeNull();
    expect(callbackApiKeyFromEnv('   ')).toBeNull();
    expect(callbackApiKeyFromEnv('short-key')).toBeNull();

    const candidate = `x${'y'.repeat(31)}`;
    expect(callbackApiKeyFromEnv(` ${candidate} `)).toBe(candidate);
    expect(voiceKeyFromEnv(undefined)).toBeNull();
    expect(voiceKeyFromEnv('not-a-key')).toBeNull();
    expect(voiceKeyFromEnv(Buffer.alloc(32, 1).toString('base64'))).toBeInstanceOf(Buffer);
  });

  it('refuses voice credential use and makes no outbound request without a key', async () => {
    const row = {
      environment: 'SANDBOX',
      username: 'sandbox',
      voiceNumber: '',
      ciphertext: 'opaque-ciphertext',
      enabled: false,
      checkedAt: null,
      checkResult: null,
      version: 1,
    };
    const db = { $queryRaw: vi.fn(async () => [row]) };
    const fetchMock = vi.fn<typeof fetch>();
    const service = new VoiceProvidersService(
      db as unknown as ConstructorParameters<typeof VoiceProvidersService>[0],
      null,
      null,
      false,
      false,
      fetchMock,
    );

    await expect(service.testConnection('actor', 'SANDBOX')).rejects.toMatchObject({
      status: 503,
    });
    await expect(
      service.save('actor', 'SANDBOX', {
        username: 'sandbox',
        voiceNumber: '',
        apiKey: 'test-only-value',
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('disables SMS dispatch by default and rejects production activation flags', async () => {
    const disabled = smsPortFromEnvironment({});
    expect(disabled.provider).toBe('UNKNOWN');
    expect(await disabled.isReady()).toMatchObject({ enabled: false, ready: false });
    await expect(
      disabled.send({
        to: '+256700000000',
        body: 'test-only',
        idempotencyKey: 'test-only-key',
        organizationId: 'org',
        campaignId: 'campaign',
        recipientId: 'recipient',
      }),
    ).rejects.toThrow('sms_provider_unavailable');

    expect(smsPortFromEnvironment({ W504_SMS_FALLBACK_ENABLED: 'true' }).provider).toBe(
      'SYNTHETIC',
    );
    expect(
      smsPortFromEnvironment({
        W504_SMS_FALLBACK_ENABLED: 'true',
        NODE_ENV: 'production',
      }).provider,
    ).toBe('UNKNOWN');
  });

  it('wires callback receipts with settlement into Africa Talking callback', () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      AfricaTalkingCallbackModule,
    ) as readonly {
      readonly provide?: unknown;
      readonly inject?: readonly unknown[];
      readonly useFactory?: (...args: unknown[]) => unknown;
    }[];
    const receiptsProvider = providers.find((provider) => provider.provide === CallbackReceipts);
    expect(receiptsProvider?.inject).toEqual([DATABASE_CLIENT, CAMPAIGN_SETTLEMENT]);

    const factory = receiptsProvider?.useFactory;
    expect(factory).toBeTypeOf('function');
    const created = factory?.({}, {}) as unknown as {
      readonly options?: { readonly settlement?: unknown };
    };
    expect(created).toBeInstanceOf(CallbackReceipts);
    expect(created.options?.settlement).toBeDefined();
  });

  it('dedupes an exact callback replay to one durable receipt', async () => {
    // The fake models the database's (source, event_key) uniqueness constraint.
    const stored = new Map<string, unknown>();
    const executeRaw = vi.fn(async (_sql: unknown, ...values: unknown[]) => {
      const eventKey = values[3];
      if (typeof eventKey !== 'string') throw new Error('unexpected receipt insert');
      if (stored.has(eventKey)) return 0;
      stored.set(eventKey, values);
      return 1;
    });
    const db = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: executeRaw,
      $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
    };
    const receipts = new CallbackReceipts(
      db as unknown as ConstructorParameters<typeof CallbackReceipts>[0],
    );
    const event = {
      source: CALLBACK_SOURCES.africasTalking,
      sessionId: 'ATVId_abc',
      eventKey: 'a'.repeat(64),
      state: 'COMPLETED' as const,
      receivedAt: new Date('2026-11-28T12:00:00.000Z'),
      occurredAt: new Date('2026-11-28T12:00:00.000Z'),
    };

    await receipts.receive(event);
    await receipts.receive({ ...event, receivedAt: new Date('2026-11-28T12:00:01.000Z') });

    expect(stored.size).toBe(1);
    expect(executeRaw).toHaveBeenCalledTimes(2);
  });
});

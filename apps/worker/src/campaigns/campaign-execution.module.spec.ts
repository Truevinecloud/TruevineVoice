import { MODULE_METADATA } from '@nestjs/common/constants';
import {
  AfricaTalkingVoiceAdapter,
  CALLBACK_SOURCES,
  FakeVoiceAdapter,
  type VoicePort,
} from '@truevine/telephony';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ExecutionSnapshotDispatchCostPolicy,
  SyntheticDispatchCostPolicy,
} from '../reliability/dispatch-cost-policy.js';
import { VoiceRuntimeModule } from '../voice-providers/voice-runtime.module.js';
import { VoiceRuntimeService, VoiceRuntimeUnavailableError } from '../voice-providers/voice-runtime.service.js';
import { VOICE_RUNTIME_CONFIG_ENABLED } from '../voice-providers/voice-runtime.tokens.js';
import {
  CampaignExecutionModule,
  createDeferredVoicePort,
  loadCallbackSource,
  loadDispatchCostPolicy,
  loadExecutionMode,
  loadRuntimeCallbackSource,
  loadVoiceAdapter,
  loadVoicePort,
} from './campaign-execution.module.js';
import { CALLBACK_SOURCE, VOICE_PORT } from './campaign-execution.tokens.js';

interface FactoryProvider {
  readonly provide?: unknown;
  readonly inject?: readonly unknown[];
  readonly useFactory?: (...args: unknown[]) => unknown;
}

function providerOf(token: unknown): FactoryProvider {
  const providers = Reflect.getMetadata(
    MODULE_METADATA.PROVIDERS,
    CampaignExecutionModule,
  ) as readonly FactoryProvider[] | undefined;
  const provider = providers?.find((entry) => entry.provide === token);
  if (!provider?.useFactory) throw new Error(`Missing factory provider for ${String(token)}`);
  return provider;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('campaign callback binding source', () => {
  it('uses the provider namespace when the provider adapter is selected', () => {
    expect(loadCallbackSource({ AT_VOICE_PROVIDER: 'true' })).toBe(CALLBACK_SOURCES.africasTalking);
  });

  it('uses the fake namespace for every non-provider adapter selection', () => {
    expect(loadCallbackSource({})).toBe(CALLBACK_SOURCES.fake);
    expect(loadCallbackSource({ AT_VOICE_PROVIDER: 'false' })).toBe(CALLBACK_SOURCES.fake);
  });
});

describe('fail-closed campaign execution configuration', () => {
  it('recognises isolated execution modes outside production', () => {
    expect(loadExecutionMode({ CAMPAIGN_EXECUTION_MODE: 'w601-test' })).toBe('w601-test');
    expect(loadExecutionMode({ CAMPAIGN_EXECUTION_MODE: 'local' })).toBe('local');
    expect(loadExecutionMode({})).toBe('disabled');
  });

  it('allows only explicit local execution mode in production and blocks test modes', () => {
    expect(loadExecutionMode({ NODE_ENV: 'production', CAMPAIGN_EXECUTION_MODE: 'local' })).toBe(
      'local',
    );
    expect(loadExecutionMode({ NODE_ENV: 'production', CAMPAIGN_EXECUTION_MODE: 'w601-test' })).toBe(
      'disabled',
    );
    expect(loadExecutionMode({ NODE_ENV: 'production' })).toBe('disabled');
  });

  it('permits a synthetic reserve only for an explicitly isolated fake mode', () => {
    const isolatedTestEnv = { NODE_ENV: 'test', AT_VOICE_PROVIDER: '' };
    expect(loadDispatchCostPolicy('w601-test', isolatedTestEnv)).toBeInstanceOf(
      SyntheticDispatchCostPolicy,
    );
  });

  it('uses the approved execution pricing snapshot outside isolated fake mode and fails closed without it', () => {
    const isolatedTestEnv = { NODE_ENV: 'test', AT_VOICE_PROVIDER: '' };
    expect(loadDispatchCostPolicy('disabled', isolatedTestEnv)).toBeInstanceOf(
      ExecutionSnapshotDispatchCostPolicy,
    );
    expect(
      loadDispatchCostPolicy('w601-test', { ...isolatedTestEnv, AT_VOICE_PROVIDER: 'true' }),
    ).toBeInstanceOf(ExecutionSnapshotDispatchCostPolicy);
    expect(
      loadDispatchCostPolicy('w601-test', { ...isolatedTestEnv, NODE_ENV: 'production' }),
    ).toBeInstanceOf(ExecutionSnapshotDispatchCostPolicy);
    expect(loadDispatchCostPolicy('disabled', { NODE_ENV: 'production' })).toBeInstanceOf(
      ExecutionSnapshotDispatchCostPolicy,
    );
  });
});

describe('voice adapter selection', () => {
  const completeProviderEnv = {
    AT_VOICE_PROVIDER: 'true',
    AT_USERNAME: 'synthetic-user',
    AT_API_KEY: 'synthetic-key',
    AT_VOICE_NUMBER: '+256700000000',
    AT_ENVIRONMENT: 'SANDBOX',
  };

  it('uses the deterministic fake adapter when provider dispatch is not enabled', () => {
    expect(loadVoiceAdapter({})).toBeInstanceOf(FakeVoiceAdapter);
    expect(loadVoiceAdapter({ AT_VOICE_PROVIDER: 'false' })).toBeInstanceOf(FakeVoiceAdapter);
  });

  it.each(['AT_USERNAME', 'AT_API_KEY', 'AT_VOICE_NUMBER', 'AT_ENVIRONMENT'] as const)(
    'refuses provider dispatch when %s is missing',
    (name) => {
      const env: NodeJS.ProcessEnv = { ...completeProviderEnv };
      delete env[name];
      expect(() => loadVoiceAdapter(env)).toThrow(
        'AT_VOICE_PROVIDER=true requires AT_USERNAME, AT_API_KEY, AT_VOICE_NUMBER and AT_ENVIRONMENT.',
      );
    },
  );

  it('constructs the provider adapter only with a complete credential set', () => {
    expect(loadVoiceAdapter(completeProviderEnv)).toBeInstanceOf(AfricaTalkingVoiceAdapter);
  });
});

describe('stored-config runtime integration', () => {
  function runtimeWith(adapter: VoicePort) {
    const requireAdapter = vi.fn(async () => adapter);
    return { runtime: { requireAdapter } as unknown as VoiceRuntimeService, requireAdapter };
  }

  function sentinelAdapter(): VoicePort {
    return {
      initiateCall: vi.fn(async () => ({ callId: 'call', state: 'DIALING', replayed: false })),
      hangUp: vi.fn(async () => ({ callId: 'call', state: 'COMPLETED' })),
      fetchCallStatus: vi.fn(async () => ({ callId: 'call', state: 'DIALING' })),
    } as unknown as VoicePort;
  }

  it('defers runtime adapter resolution when enabled so boot does not depend on provider readiness', async () => {
    const adapter = sentinelAdapter();
    const { runtime, requireAdapter } = runtimeWith(adapter);

    const imports = Reflect.getMetadata(
      MODULE_METADATA.IMPORTS,
      CampaignExecutionModule,
    ) as readonly unknown[];
    expect(imports).toContain(VoiceRuntimeModule);

    const voiceProvider = providerOf(VOICE_PORT);
    expect(voiceProvider.inject).toEqual([VOICE_RUNTIME_CONFIG_ENABLED, VoiceRuntimeService]);

    const port = await voiceProvider.useFactory?.(true, runtime) as VoicePort;
    // Boot-time resolution must not touch the provider.
    expect(requireAdapter).not.toHaveBeenCalled();

    await expect(port.initiateCall({ to: '+256700000000', callId: 'attempt-1', organizationId: 'org', idempotencyKey: 'k' } as never)).resolves.toEqual(
      { callId: 'call', state: 'DIALING', replayed: false },
    );
    expect(requireAdapter).toHaveBeenCalledTimes(1);

    const callbackProvider = providerOf(CALLBACK_SOURCE);
    expect(callbackProvider.inject).toEqual([VOICE_RUNTIME_CONFIG_ENABLED]);
    expect(callbackProvider.useFactory?.(true)).toBe(CALLBACK_SOURCES.africasTalking);
  });

  it('preserves the legacy fake and AT_* selection when the runtime gate is off', async () => {
    const { runtime, requireAdapter } = runtimeWith(sentinelAdapter());
    const voiceProvider = providerOf(VOICE_PORT);
    const callbackProvider = providerOf(CALLBACK_SOURCE);

    expect(await voiceProvider.useFactory?.(false, runtime, {})).toBeInstanceOf(FakeVoiceAdapter);
    expect(
      await voiceProvider.useFactory?.(false, runtime, {
        AT_VOICE_PROVIDER: 'true',
        AT_USERNAME: 'synthetic-user',
        AT_API_KEY: 'synthetic-key',
        AT_VOICE_NUMBER: '+256700000000',
        AT_ENVIRONMENT: 'SANDBOX',
      }),
    ).toBeInstanceOf(AfricaTalkingVoiceAdapter);
    expect(requireAdapter).not.toHaveBeenCalled();

    expect(callbackProvider.useFactory?.(false, {})).toBe(CALLBACK_SOURCES.fake);
    expect(callbackProvider.useFactory?.(false, { AT_VOICE_PROVIDER: 'true' })).toBe(
      CALLBACK_SOURCES.africasTalking,
    );
    expect(loadRuntimeCallbackSource(false, {})).toBe(CALLBACK_SOURCES.fake);
    expect(loadRuntimeCallbackSource(false, { AT_VOICE_PROVIDER: 'true' })).toBe(
      CALLBACK_SOURCES.africasTalking,
    );
  });

  it('returns a deferred runtime port with no automatic retry wrapper', async () => {
    const adapter = sentinelAdapter();
    const { runtime, requireAdapter } = runtimeWith(adapter);
    const voiceProvider = providerOf(VOICE_PORT);

    const port = loadVoicePort(true, runtime, {});
    const factoryPort = (await voiceProvider.useFactory?.(true, runtime)) as VoicePort;
    expect(requireAdapter).not.toHaveBeenCalled();

    await expect(port.initiateCall({ to: '+256700000000', callId: 'attempt-1', organizationId: 'org', idempotencyKey: 'k' } as never)).resolves.toEqual(
      { callId: 'call', state: 'DIALING', replayed: false },
    );
    await expect(factoryPort.fetchCallStatus({ callId: 'call' } as never)).resolves.toEqual(
      { callId: 'call', state: 'DIALING' },
    );
    // One resolution per call (no hidden retry, no cached auto-retry wrapper).
    expect(requireAdapter).toHaveBeenCalledTimes(2);
  });

  it('allows explicit local mode in production only when configured, default remains disabled', () => {
    expect(
      loadExecutionMode({
        NODE_ENV: 'production',
        CAMPAIGN_EXECUTION_MODE: 'local',
        VOICE_RUNTIME_CONFIG_ENABLED: 'true',
        VOICE_PROVIDER_ENVIRONMENT: 'PRODUCTION',
        VOICE_PRODUCTION_ACTIVATION_AUTHORIZED: 'true',
      }),
    ).toBe('local');
    expect(
      loadExecutionMode({
        NODE_ENV: 'production',
        VOICE_RUNTIME_CONFIG_ENABLED: 'true',
        VOICE_PROVIDER_ENVIRONMENT: 'PRODUCTION',
        VOICE_PRODUCTION_ACTIVATION_AUTHORIZED: 'true',
      }),
    ).toBe('disabled');
  });

  it('does not resolve the runtime adapter at boot when emergency stop is active; it fails closed at call time', async () => {
    const requireAdapter = vi.fn(async () => {
      throw new VoiceRuntimeUnavailableError('emergency_stop_active');
    });
    const runtime = { requireAdapter } as unknown as VoiceRuntimeService;

    // Simulates the incident config: runtime enabled, emergency stop active,
    // campaign execution disabled. Boot-time provider wiring must not throw.
    expect(loadExecutionMode({ NODE_ENV: 'production', CAMPAIGN_EXECUTION_MODE: 'disabled' })).toBe('disabled');
    const port = loadVoicePort(true, runtime, { NODE_ENV: 'production', CAMPAIGN_EXECUTION_MODE: 'disabled' });
    expect(requireAdapter).not.toHaveBeenCalled();

    await expect(
      port.initiateCall({ to: '+256700000000', callId: 'attempt-1', organizationId: 'org', idempotencyKey: 'k' } as never),
    ).rejects.toMatchObject({ name: 'VoiceRuntimeUnavailableError', reason: 'emergency_stop_active' });
    expect(requireAdapter).toHaveBeenCalledTimes(1);
  });

  it('fails closed at call time when runtime config is missing/invalid, without boot-time resolution', async () => {
    const requireAdapter = vi.fn(async () => {
      throw new VoiceRuntimeUnavailableError('configuration_missing');
    });
    const runtime = { requireAdapter } as unknown as VoiceRuntimeService;

    const port = loadVoicePort(true, runtime, { NODE_ENV: 'production' });
    expect(requireAdapter).not.toHaveBeenCalled();

    await expect(
      port.fetchCallStatus({ callId: 'call' } as never),
    ).rejects.toMatchObject({ name: 'VoiceRuntimeUnavailableError', reason: 'configuration_missing' });
  });
});

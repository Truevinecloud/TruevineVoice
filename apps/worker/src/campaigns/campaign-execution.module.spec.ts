import { AfricaTalkingVoiceAdapter, CALLBACK_SOURCES, FakeVoiceAdapter } from '@truevine/telephony';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FailClosedDispatchCostPolicy,
  SyntheticDispatchCostPolicy,
} from '../reliability/dispatch-cost-policy.js';
import {
  loadCallbackSource,
  loadDispatchCostPolicy,
  loadExecutionMode,
  loadVoiceAdapter,
} from './campaign-execution.module.js';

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

  it('disables every execution mode in production', () => {
    expect(loadExecutionMode({ NODE_ENV: 'production', CAMPAIGN_EXECUTION_MODE: 'local' })).toBe(
      'disabled',
    );
    expect(loadExecutionMode({ NODE_ENV: 'production', CAMPAIGN_EXECUTION_MODE: 'w601-test' })).toBe(
      'disabled',
    );
  });

  it('permits a synthetic reserve only for an explicitly isolated fake mode', () => {
    const isolatedTestEnv = { NODE_ENV: 'test', AT_VOICE_PROVIDER: '' };
    expect(loadDispatchCostPolicy('w601-test', isolatedTestEnv)).toBeInstanceOf(
      SyntheticDispatchCostPolicy,
    );
    expect(loadDispatchCostPolicy('disabled', isolatedTestEnv)).toBeInstanceOf(
      FailClosedDispatchCostPolicy,
    );
    expect(
      loadDispatchCostPolicy('w601-test', { ...isolatedTestEnv, AT_VOICE_PROVIDER: 'true' }),
    ).toBeInstanceOf(FailClosedDispatchCostPolicy);
    expect(
      loadDispatchCostPolicy('w601-test', { ...isolatedTestEnv, NODE_ENV: 'production' }),
    ).toBeInstanceOf(FailClosedDispatchCostPolicy);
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

import { Module } from '@nestjs/common';
import {
  AfricaTalkingVoiceAdapter,
  CALLBACK_SOURCES,
  FakeVoiceAdapter,
  type CallbackSource,
  type VoicePort,
} from '@truevine/telephony';

import {
  DISPATCH_COST_POLICY,
  ExecutionSnapshotDispatchCostPolicy,
  SyntheticDispatchCostPolicy,
} from '../reliability/dispatch-cost-policy.js';
import { DispatchGuard } from '../reliability/dispatch-guard.service.js';
import { VoiceRuntimeModule } from '../voice-providers/voice-runtime.module.js';
import { VoiceRuntimeService } from '../voice-providers/voice-runtime.service.js';
import { VOICE_RUNTIME_CONFIG_ENABLED } from '../voice-providers/voice-runtime.tokens.js';
import { CampaignExecutionClaimService } from './campaign-execution-claim.service.js';
import { CALLBACK_SOURCE, VOICE_PORT } from './campaign-execution.tokens.js';
import {
  CAMPAIGN_EXECUTION_MODE,
  CampaignExecutionProcessor,
  type CampaignExecutionMode,
} from './campaign-execution.processor.js';
import { CampaignCallInitiationService } from './campaign-call-initiation.service.js';
import { CallInitiationReconciliationService } from './call-initiation-reconciliation.service.js';

export { CALLBACK_SOURCE, VOICE_PORT } from './campaign-execution.tokens.js';

export function loadExecutionMode(env: NodeJS.ProcessEnv = process.env): CampaignExecutionMode {
  // No approved tariff or live provider account exists in this repository.
  // Production therefore never enters an execution mode, even if a test mode
  // name is present in a mistaken configuration.
  if (env['NODE_ENV'] === 'production') return 'disabled';

  const raw = env['CAMPAIGN_EXECUTION_MODE'];
  if (raw === 'disabled' || raw === 'w402-test' || raw === 'w601-test' || raw === 'local') {
    return raw;
  }
  return 'disabled';
}

export function loadVoiceAdapter(env: NodeJS.ProcessEnv = process.env): VoicePort {
  if (env['AT_VOICE_PROVIDER'] === 'true') {
    const username = env['AT_USERNAME'];
    const apiKey = env['AT_API_KEY'];
    const voiceNumber = env['AT_VOICE_NUMBER'];
    const environment = env['AT_ENVIRONMENT'] as 'SANDBOX' | 'PRODUCTION' | undefined;

    if (!username || !apiKey || !voiceNumber || !environment) {
      throw new Error(
        'AT_VOICE_PROVIDER=true requires AT_USERNAME, AT_API_KEY, AT_VOICE_NUMBER and AT_ENVIRONMENT.',
      );
    }

    return new AfricaTalkingVoiceAdapter({
      username,
      apiKey,
      voiceNumber,
      environment,
      fetch,
    });
  }

  return new FakeVoiceAdapter();
}

/**
 * The callback namespace is part of a durable binding key, so it is derived
 * from the selected adapter rather than from a mutable process role name. This
 * keeps fake, provider and synthetic receipts in separate namespaces.
 */
export function loadCallbackSource(env: NodeJS.ProcessEnv = process.env): CallbackSource {
  return env['AT_VOICE_PROVIDER'] === 'true'
    ? CALLBACK_SOURCES.africasTalking
    : CALLBACK_SOURCES.fake;
}

/**
 * Stored-configuration dispatch replaces the legacy isolated AT_* path only
 * when explicitly enabled. The adapter returned by the runtime reader is used
 * as-is: no retry wrapper is added here, so idempotency, duplicate prevention
 * and ambiguous-response handling remain in the initiation/reconciliation
 * services.
 */
export async function loadVoicePort(
  runtimeEnabled: boolean,
  runtime: VoiceRuntimeService,
  env: NodeJS.ProcessEnv = process.env,
): Promise<VoicePort> {
  if (runtimeEnabled) return runtime.requireAdapter();
  return loadVoiceAdapter(env);
}

export function loadRuntimeCallbackSource(
  runtimeEnabled: boolean,
  env: NodeJS.ProcessEnv = process.env,
): CallbackSource {
  if (runtimeEnabled) return CALLBACK_SOURCES.africasTalking;
  return loadCallbackSource(env);
}

export function loadDispatchCostPolicy(
  mode: CampaignExecutionMode,
  env: NodeJS.ProcessEnv = process.env,
) {
  const isolated =
    env['AT_VOICE_PROVIDER'] !== 'true' &&
    env['NODE_ENV'] !== 'production' &&
    (mode === 'local' ||
      ((mode === 'w402-test' || mode === 'w601-test') && env['NODE_ENV'] === 'test'));
  // Explicitly isolated fake-adapter modes use a synthetic reserve. All other
  // modes resolve the reservation from the campaign execution's approved pricing
  // snapshot and fail closed when that snapshot is missing or invalid.
  return isolated ? new SyntheticDispatchCostPolicy(1_000n) : new ExecutionSnapshotDispatchCostPolicy();
}

@Module({
  imports: [VoiceRuntimeModule],
  providers: [
    CampaignExecutionProcessor,
    { provide: CAMPAIGN_EXECUTION_MODE, useFactory: loadExecutionMode },
    {
      provide: DISPATCH_COST_POLICY,
      useFactory: loadDispatchCostPolicy,
      inject: [CAMPAIGN_EXECUTION_MODE],
    },
    DispatchGuard,
    CampaignExecutionClaimService,
    {
      provide: VOICE_PORT,
      useFactory: loadVoicePort,
      inject: [VOICE_RUNTIME_CONFIG_ENABLED, VoiceRuntimeService],
    },
    {
      provide: CALLBACK_SOURCE,
      useFactory: loadRuntimeCallbackSource,
      inject: [VOICE_RUNTIME_CONFIG_ENABLED],
    },
    CallInitiationReconciliationService,
    CampaignCallInitiationService,
  ],
  exports: [
    CampaignExecutionProcessor,
    CampaignExecutionClaimService,
    CampaignCallInitiationService,
    CallInitiationReconciliationService,
  ],
})
export class CampaignExecutionModule {}
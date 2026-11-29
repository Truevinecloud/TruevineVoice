import { Module } from '@nestjs/common';
import {
  VOICE_CREDENTIAL_KEY,
  voiceKeyFromEnv,
} from '@truevine/telephony';

import {
  loadVoiceEmergencyStop,
  loadVoiceProductionActivationAuthorized,
  loadVoiceRuntimeConfigEnabled,
  loadVoiceRuntimeEnvironment,
} from './voice-runtime.config.js';
import { VoiceRuntimeService } from './voice-runtime.service.js';
import {
  VOICE_EMERGENCY_STOP,
  VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
  VOICE_RUNTIME_CONFIG_ENABLED,
  VOICE_RUNTIME_ENVIRONMENT,
  VOICE_RUNTIME_FETCH,
} from './voice-runtime.tokens.js';

/**
 * Stored provider configuration is opt-in. With every gate off this module
 * resolves an inert key, a sandbox environment and a reader that never queries
 * PostgreSQL or calls the provider.
 */
@Module({
  providers: [
    VoiceRuntimeService,
    {
      provide: VOICE_CREDENTIAL_KEY,
      useFactory: () => voiceKeyFromEnv(process.env['VOICE_CREDENTIAL_ENCRYPTION_KEY']),
    },
    { provide: VOICE_RUNTIME_CONFIG_ENABLED, useFactory: loadVoiceRuntimeConfigEnabled },
    { provide: VOICE_RUNTIME_ENVIRONMENT, useFactory: loadVoiceRuntimeEnvironment },
    {
      provide: VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
      useFactory: loadVoiceProductionActivationAuthorized,
    },
    { provide: VOICE_EMERGENCY_STOP, useFactory: loadVoiceEmergencyStop },
    { provide: VOICE_RUNTIME_FETCH, useFactory: () => globalThis.fetch },
  ],
  exports: [
    VoiceRuntimeService,
    VOICE_CREDENTIAL_KEY,
    VOICE_RUNTIME_CONFIG_ENABLED,
    VOICE_RUNTIME_ENVIRONMENT,
    VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
    VOICE_EMERGENCY_STOP,
    VOICE_RUNTIME_FETCH,
  ],
})
export class VoiceRuntimeModule {}

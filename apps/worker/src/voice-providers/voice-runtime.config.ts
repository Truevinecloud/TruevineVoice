import { isVoiceEnvironment, type VoiceEnvironment } from '@truevine/telephony';

/** Resolvers for the opt-in gates that control stored provider configuration. */

export function loadVoiceRuntimeConfigEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env['VOICE_RUNTIME_CONFIG_ENABLED'] === 'true';
}

export function loadVoiceRuntimeEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): VoiceEnvironment {
  const raw = env['VOICE_PROVIDER_ENVIRONMENT'];
  if (isVoiceEnvironment(raw)) return raw;

  // The default is inert only. Once stored configuration is enabled, an
  // explicit, exactly-valid environment is mandatory: guessing SANDBOX could
  // silently select the wrong provider host and the wrong ciphertext AAD.
  if (loadVoiceRuntimeConfigEnabled(env)) {
    throw new Error(
      'VOICE_PROVIDER_ENVIRONMENT must be SANDBOX or PRODUCTION when VOICE_RUNTIME_CONFIG_ENABLED=true.',
    );
  }
  return 'SANDBOX';
}

export function loadVoiceProductionActivationAuthorized(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env['VOICE_PRODUCTION_ACTIVATION_AUTHORIZED'] === 'true';
}

export function loadVoiceEmergencyStop(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['VOICE_EMERGENCY_STOP'] === 'true';
}

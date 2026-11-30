import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';
import {
  AfricaTalkingVoiceAdapter,
  canDecryptVoiceCredential,
  decryptVoiceCredential,
  isProviderVoiceNumber,
  isVoiceEnvironment,
  VOICE_CREDENTIAL_KEY,
  type AfricaTalkingVoiceAdapterOptions,
  type VoiceEnvironment,
} from '@truevine/telephony';

import { DATABASE_CLIENT } from '../tokens.js';
import {
  VOICE_EMERGENCY_STOP,
  VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
  VOICE_RUNTIME_CONFIG_ENABLED,
  VOICE_RUNTIME_ENVIRONMENT,
  VOICE_RUNTIME_FETCH,
} from './voice-runtime.tokens.js';

type VoiceRuntimeDatabase = Pick<PrismaClient, '$queryRaw'>;

/** Stable, non-secret outcomes for runtime readiness and failure diagnostics. */
export const VOICE_RUNTIME_READINESS_REASON_CODES = [
  'runtime_disabled',
  'emergency_stop_active',
  'production_activation_unauthorized',
  'encryption_key_unavailable',
  'configuration_read_failed',
  'configuration_missing',
  'environment_mismatch',
  'credential_decryption_failed',
  'configuration_incomplete',
  'voice_number_invalid',
  'verification_missing',
  'configuration_disabled',
] as const;

export type VoiceRuntimeUnavailableReason =
  (typeof VOICE_RUNTIME_READINESS_REASON_CODES)[number];

export interface VoiceRuntimeReadiness {
  readonly ready: boolean;
  readonly reason: VoiceRuntimeUnavailableReason | null;
}

interface VoiceConfigurationRow {
  readonly environment: unknown;
  readonly username: unknown;
  readonly voiceNumber: unknown;
  readonly ciphertext: unknown;
  readonly enabled: unknown;
  readonly checkedAt: unknown;
  readonly checkResult: unknown;
}

type Resolution =
  | { readonly ok: true; readonly options: AfricaTalkingVoiceAdapterOptions }
  | { readonly ok: false; readonly reason: VoiceRuntimeUnavailableReason };

const READY: VoiceRuntimeReadiness = Object.freeze({ ready: true, reason: null });

function unavailable(reason: VoiceRuntimeUnavailableReason): VoiceRuntimeReadiness {
  return Object.freeze({ ready: false, reason });
}

function failure(reason: VoiceRuntimeUnavailableReason): Resolution {
  return { ok: false, reason };
}

/**
 * Neutral failure type. Neither the message nor the metadata ever carries a
 * decrypted credential, ciphertext, provider error or database error.
 */
export class VoiceRuntimeUnavailableError extends Error {
  constructor(readonly reason: VoiceRuntimeUnavailableReason) {
    super(`Voice provider runtime configuration is unavailable (${reason}).`);
    this.name = 'VoiceRuntimeUnavailableError';
  }
}

/**
 * Reads the platform-owned stored provider configuration and constructs an
 * adapter only when every gate and verification invariant holds.
 *
 * This reader performs no provider request. The injected fetch is passed to
 * the adapter for later call initiation only; readiness and resolution never
 * invoke it. Provider credentials are decrypted in memory, used solely as
 * constructor options, and never logged or returned by this service.
 */
@Injectable()
export class VoiceRuntimeService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: VoiceRuntimeDatabase,
    @Inject(VOICE_CREDENTIAL_KEY) private readonly key: Buffer | null,
    @Inject(VOICE_RUNTIME_CONFIG_ENABLED) private readonly enabled: boolean,
    @Inject(VOICE_RUNTIME_ENVIRONMENT) private readonly environment: VoiceEnvironment,
    @Inject(VOICE_PRODUCTION_ACTIVATION_AUTHORIZED)
    private readonly productionAuthorized: boolean,
    @Inject(VOICE_EMERGENCY_STOP) private readonly emergencyStop: boolean,
    @Inject(VOICE_RUNTIME_FETCH) private readonly request: typeof fetch,
  ) {}

  async readiness(): Promise<VoiceRuntimeReadiness> {
    const resolution = await this.resolve();
    return resolution.ok ? READY : unavailable(resolution.reason);
  }

  async requireAdapter(): Promise<AfricaTalkingVoiceAdapter> {
    const resolution = await this.resolve();
    if (!resolution.ok) throw new VoiceRuntimeUnavailableError(resolution.reason);

    try {
      return new AfricaTalkingVoiceAdapter(resolution.options);
    } catch {
      // All adapter inputs were validated above. A constructor failure must
      // still be reported without echoing any credential value.
      throw new VoiceRuntimeUnavailableError('configuration_incomplete');
    }
  }

  private async resolve(): Promise<Resolution> {
    if (!this.enabled) return failure('runtime_disabled');
    if (this.emergencyStop) return failure('emergency_stop_active');
    if (this.environment === 'PRODUCTION' && !this.productionAuthorized) {
      return failure('production_activation_unauthorized');
    }

    const key = this.key;
    if (!key) return failure('encryption_key_unavailable');

    let rows: VoiceConfigurationRow[];
    try {
      rows = await this.db.$queryRaw<VoiceConfigurationRow[]>`
        SELECT environment, username, voice_number AS "voiceNumber", ciphertext, enabled,
               checked_at AS "checkedAt", check_result AS "checkResult"
        FROM voice_provider_configurations
        WHERE environment = ${this.environment}
      `;
    } catch {
      // Database errors can contain connection details. Report only the code.
      return failure('configuration_read_failed');
    }

    const row = rows[0];
    if (!row) return failure('configuration_missing');
    if (!isVoiceEnvironment(row.environment) || row.environment !== this.environment) {
      return failure('environment_mismatch');
    }

    const ciphertext = row.ciphertext;
    if (
      typeof ciphertext !== 'string' ||
      !canDecryptVoiceCredential(key, this.environment, ciphertext)
    ) {
      return failure('credential_decryption_failed');
    }

    let apiKey: string;
    try {
      apiKey = decryptVoiceCredential(key, this.environment, ciphertext);
    } catch {
      return failure('credential_decryption_failed');
    }
    if (!apiKey) return failure('credential_decryption_failed');

    const username = row.username;
    if (typeof username !== 'string' || username.trim() === '') {
      return failure('configuration_incomplete');
    }
    const voiceNumber = row.voiceNumber;
    if (!isProviderVoiceNumber(voiceNumber)) return failure('voice_number_invalid');
    if (
      row.checkResult !== 'verified' ||
      !(row.checkedAt instanceof Date) ||
      Number.isNaN(row.checkedAt.getTime())
    ) {
      return failure('verification_missing');
    }
    if (row.enabled !== true) return failure('configuration_disabled');

    return {
      ok: true,
      options: {
        username,
        apiKey,
        voiceNumber,
        environment: this.environment,
        fetch: this.request,
      },
    };
  }
}

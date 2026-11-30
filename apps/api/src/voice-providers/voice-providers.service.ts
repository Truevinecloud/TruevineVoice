import { createHash } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isSafeAuditMetadata } from '@truevine/auth';
import type { PrismaClient } from '@truevine/database';
import {
  canDecryptVoiceCredential,
  decryptVoiceCredential,
  encryptVoiceCredential,
  isProviderVoiceNumber,
  isVoiceEnvironment,
  VOICE_CREDENTIAL_KEY,
  VOICE_ENVIRONMENTS,
  type VoiceEnvironment,
} from '@truevine/telephony';

import { DATABASE_CLIENT } from '../tokens.js';

/** Outbound provider check only. Readiness, activation and rotation never use it. */
export const VOICE_FETCH = Symbol('VOICE_FETCH');
/** Parse `VOICE_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` with `voiceKeyFromEnv`. */
export const VOICE_CREDENTIAL_KEY_PREVIOUS = Symbol('VOICE_CREDENTIAL_KEY_PREVIOUS');
/** `true` only; any other value, including absent, is false. */
export const VOICE_PRODUCTION_ACTIVATION_AUTHORIZED = Symbol(
  'VOICE_PRODUCTION_ACTIVATION_AUTHORIZED',
);
/** `true` only; any other value, including absent, is false. */
export const VOICE_EMERGENCY_STOP = Symbol('VOICE_EMERGENCY_STOP');

const ACTIVATION_AUTHORIZATION = 'PLATFORM_OWNER_ACTIVATION';
const HISTORY_LIMIT = 100;
const PRINTABLE_API_KEY = /^[\x21-\x7e]{1,512}$/;

export type Environment = VoiceEnvironment;
export const ENVIRONMENTS = VOICE_ENVIRONMENTS;

export type ReadinessReasonCode =
  | 'PROVIDER_STATUS_UNAVAILABLE'
  | 'EMERGENCY_STOP'
  | 'PRODUCTION_GATE_DISABLED'
  | 'NOT_CONFIGURED'
  | 'KEY_UNAVAILABLE'
  | 'CREDENTIAL_UNDECRYPTABLE'
  | 'NOT_VERIFIED'
  | 'NO_VERIFICATION_TIME'
  | 'VOICE_NUMBER_INVALID'
  | 'DISABLED';

export interface ReadinessReason {
  readonly code: ReadinessReasonCode;
  readonly message: string;
}

export interface Readiness {
  readonly ready: boolean;
  readonly configured: boolean;
  readonly keyDecryptable: boolean;
  readonly verified: boolean;
  readonly verificationTimePresent: boolean;
  readonly voiceNumberValid: boolean;
  readonly enabled: boolean;
  readonly productionAuthorized: boolean;
  readonly emergencyStop: boolean;
  readonly reasons: readonly ReadinessReason[];
}

export interface VoiceProviderView {
  readonly environment: Environment;
  readonly username: string;
  readonly voiceNumber: string;
  readonly keyPresent: boolean;
  readonly enabled: boolean;
  readonly checkedAt: Date | null;
  readonly checkResult: Check | null;
  readonly version: number;
  readonly voiceReady: boolean;
  readonly readiness: Readiness;
}

export interface VoiceProviderDiagnostic {
  readonly environment: Environment;
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly ready: boolean;
  readonly reasons: readonly ReadinessReason[];
}

export interface VoiceProviderHistoryEvent {
  readonly occurredAt: Date;
  readonly actorUserId: string;
  readonly action: string;
  readonly outcome: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

type Check = 'verified' | 'rejected' | 'unavailable';
type AuditAction =
  | 'configured'
  | 'connection_tested'
  | 'activated'
  | 'deactivated'
  | 'credentials_rotated'
  | 'credentials_reencrypted';

interface Configuration {
  environment: Environment;
  username: string;
  voiceNumber: string;
  ciphertext: string;
  enabled: boolean;
  checkedAt: Date | null;
  checkResult: Check | null;
  version: number;
}

type Database = Pick<PrismaClient, '$queryRaw' | '$transaction' | 'identityAuditEvent'>;

interface WriteOptions {
  /** Re-encryption preserves every field, including the optimistic version. */
  readonly incrementVersion?: boolean;
  readonly auditMetadata?: Readonly<Record<string, unknown>>;
}

const REASON_MESSAGES: Readonly<Record<ReadinessReasonCode, string>> = {
  PROVIDER_STATUS_UNAVAILABLE: 'Provider status could not be read.',
  EMERGENCY_STOP: 'Voice readiness is halted by the emergency stop.',
  PRODUCTION_GATE_DISABLED: 'Production activation is not authorized in this deployment.',
  NOT_CONFIGURED: 'Save the provider configuration first.',
  KEY_UNAVAILABLE: 'The current credential encryption key is unavailable.',
  CREDENTIAL_UNDECRYPTABLE:
    'The stored credential cannot be decrypted with the current key and environment.',
  NOT_VERIFIED: 'The stored credential has not been verified successfully.',
  NO_VERIFICATION_TIME: 'The stored credential has no verification time.',
  VOICE_NUMBER_INVALID: 'A provider-issued voice number in E.164 format is required.',
  DISABLED: 'The selected environment is disabled.',
};

function reason(code: ReadinessReasonCode): ReadinessReason {
  return { code, message: REASON_MESSAGES[code] };
}

/** Strict, key-by-key body validation. A body-only flag is never accepted. */
function strictBody(
  input: unknown,
  allowedKeys: readonly string[],
  label: string,
): Record<string, unknown> {
  if (input === undefined || input === null) {
    if (allowedKeys.length === 0) return {};
    throw new BadRequestException(`${label} is required.`);
  }
  if (
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Object.prototype
  ) {
    throw new BadRequestException(`${label} must be an object.`);
  }
  const record = input as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const expected = [...allowedKeys].sort();
  if (
    keys.length !== expected.length ||
    keys.some((key, index) => key !== expected[index])
  ) {
    throw new BadRequestException(`${label} contains unexpected or missing fields.`);
  }
  return record;
}

function activationBody(input: unknown): boolean {
  const body = strictBody(input, ['authorization', 'enabled'], 'Activation request');
  if (body['authorization'] !== ACTIVATION_AUTHORIZATION) {
    throw new BadRequestException('A Platform Owner activation authorization is required.');
  }
  if (typeof body['enabled'] !== 'boolean') {
    throw new BadRequestException('Specify whether to enable the provider.');
  }
  return body['enabled'];
}

function rotationBody(input: unknown): string {
  const body = strictBody(input, ['apiKey'], 'Rotation request');
  const apiKey = body['apiKey'];
  if (typeof apiKey !== 'string' || !PRINTABLE_API_KEY.test(apiKey)) {
    throw new BadRequestException('Enter a valid API key (1–512 printable characters).');
  }
  return apiKey;
}

function keyFingerprint(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 8);
}

function verificationTimePresent(value: Date | null): boolean {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function safeSnapshot(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  if (typeof raw['enabled'] === 'boolean') result['enabled'] = raw['enabled'];
  if (raw['verification'] === null || raw['verification'] === 'verified' ||
      raw['verification'] === 'rejected' || raw['verification'] === 'unavailable') {
    result['verification'] = raw['verification'];
  }
  if (typeof raw['version'] === 'number' && Number.isFinite(raw['version'])) {
    result['version'] = raw['version'];
  }
  return Object.keys(result).length > 0 ? result : null;
}

/** Explicit allowlist: audit metadata never becomes an arbitrary read surface. */
function sanitizeHistoryMetadata(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  if (typeof raw['environment'] === 'string') result['environment'] = raw['environment'];
  if (typeof raw['credentialsReplaced'] === 'boolean') {
    result['credentialsReplaced'] = raw['credentialsReplaced'];
  }
  if (typeof raw['keyFingerprint'] === 'string' && /^[0-9a-f]{8}$/.test(raw['keyFingerprint'])) {
    result['keyFingerprint'] = raw['keyFingerprint'];
  }
  if (raw['authorizationIntent'] === ACTIVATION_AUTHORIZATION) {
    result['authorizationIntent'] = ACTIVATION_AUTHORIZATION;
  }
  if (typeof raw['reason'] === 'string' && /^[a-z_]{1,64}$/.test(raw['reason'])) {
    result['reason'] = raw['reason'];
  }
  const before = safeSnapshot(raw['before']);
  if (before) result['before'] = before;
  const after = safeSnapshot(raw['after']);
  if (after) result['after'] = after;
  return result;
}

function historyEnvironment(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const environment = (value as Record<string, unknown>)['environment'];
  return typeof environment === 'string' ? environment : undefined;
}

export function environmentOf(value: string): Environment {
  if (!isVoiceEnvironment(value)) {
    throw new BadRequestException('Invalid voice provider environment.');
  }
  return value;
}

@Injectable()
export class VoiceProvidersService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: Database,
    @Inject(VOICE_CREDENTIAL_KEY) private readonly key: Buffer | null,
    @Inject(VOICE_CREDENTIAL_KEY_PREVIOUS) private readonly previousKey: Buffer | null,
    @Inject(VOICE_PRODUCTION_ACTIVATION_AUTHORIZED)
    private readonly productionAuthorized: boolean,
    @Inject(VOICE_EMERGENCY_STOP) private readonly emergencyStop: boolean,
    @Inject(VOICE_FETCH) private readonly request: typeof fetch,
  ) {}

  async list(): Promise<readonly VoiceProviderView[]> {
    const rows = await this.db.$queryRaw<Configuration[]>`
      SELECT environment, username, voice_number AS "voiceNumber", ciphertext, enabled,
             checked_at AS "checkedAt", check_result AS "checkResult", version
      FROM voice_provider_configurations
    `;
    return ENVIRONMENTS.map((environment) =>
      this.view(environment, rows.find((row) => row.environment === environment)),
    );
  }

  async readiness(environment: string): Promise<Readiness> {
    const selected = environmentOf(environment);
    return this.deriveReadiness(selected, await this.load(selected));
  }

  async diagnostics(): Promise<readonly VoiceProviderDiagnostic[] | null> {
    try {
      return await Promise.all(
        ENVIRONMENTS.map(async (environment) => {
          const state = await this.readiness(environment);
          return {
            environment,
            configured: state.configured,
            enabled: state.enabled,
            ready: state.ready,
            reasons: state.reasons,
          };
        }),
      );
    } catch {
      return null;
    }
  }

  async history(environment: string): Promise<readonly VoiceProviderHistoryEvent[]> {
    const selected = environmentOf(environment);
    // PostgreSQL via Prisma, not raw SQL. The JSON predicate narrows the
    // environment at the database; the explicit projection below is a second
    // boundary in case historical metadata used a different shape.
    const events = await this.db.identityAuditEvent.findMany({
      where: {
        action: { startsWith: 'platform.voice_provider.' },
        metadata: { path: ['environment'], equals: selected },
      },
      orderBy: { occurredAt: 'desc' },
      take: HISTORY_LIMIT,
      select: {
        occurredAt: true,
        actorUserId: true,
        action: true,
        outcome: true,
        metadata: true,
      },
    });
    return events
      .filter((event) => historyEnvironment(event.metadata) === selected)
      .map((event) => ({
        occurredAt: event.occurredAt,
        actorUserId: event.actorUserId,
        action: event.action,
        outcome: String(event.outcome),
        metadata: sanitizeHistoryMetadata(event.metadata),
      }));
  }

  async save(actorUserId: string, environment: Environment, input: unknown) {
    const selected = this.requireEnvironment(environment);
    const body = (input ?? {}) as Record<string, unknown>;
    const username = body['username'];
    const voiceNumber = body['voiceNumber'];
    const apiKey = body['apiKey'];
    const validVoiceNumber =
      typeof voiceNumber === 'string' &&
      (voiceNumber === '' || isProviderVoiceNumber(voiceNumber));
    if (
      typeof username !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(username) ||
      (selected === 'SANDBOX') !== (username.toLowerCase() === 'sandbox') ||
      !validVoiceNumber ||
      (selected === 'PRODUCTION' && voiceNumber === '') ||
      (apiKey !== undefined && (typeof apiKey !== 'string' || !PRINTABLE_API_KEY.test(apiKey)))
    ) {
      throw new BadRequestException(
        selected === 'PRODUCTION'
          ? 'Enter a valid application username, provider-issued voice number and API key.'
          : 'Enter a valid sandbox application username, API key and optional voice number.',
      );
    }
    const current = await this.load(selected);
    if (apiKey === undefined && (!current || current.username !== username)) {
      throw new BadRequestException('An API key is required for this application username.');
    }
    const ciphertext = typeof apiKey === 'string'
      ? encryptVoiceCredential(this.requireKey(), selected, apiKey)
      : current!.ciphertext;
    return this.write(actorUserId, current, {
      environment: selected, username, voiceNumber, ciphertext,
      enabled: false, checkedAt: null, checkResult: null, version: 1,
    }, 'configured');
  }

  async testConnection(actorUserId: string, environment: Environment) {
    const selected = this.requireEnvironment(environment);
    const current = await this.requiredConfiguration(selected);
    const key = this.requireKey();
    let result: Check = 'unavailable';
    try {
      const host = selected === 'SANDBOX' ? 'api.sandbox.africastalking.com' : 'api.africastalking.com';
      const target = new URL(`https://${host}/version1/user`);
      target.searchParams.set('username', current.username);
      const response = await this.request(target, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          apiKey: decryptVoiceCredential(key, selected, current.ciphertext),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      });
      if (response.status === 401 || response.status === 403) result = 'rejected';
      if (response.status === 200) {
        const data = (await response.json()) as {
          userData?: { balance?: unknown };
          UserData?: { balance?: unknown };
        };
        // Africa's Talking documents `userData`; earlier fixtures used `UserData`.
        const balance = data?.userData?.balance ?? data?.UserData?.balance;
        if (typeof balance === 'string') result = 'verified';
      } else {
        await response.body?.cancel();
      }
    } catch {
      // Provider and decryption errors can carry credential or account data.
    }
    return this.write(actorUserId, current, {
      ...current, checkedAt: new Date(), checkResult: result,
      enabled: current.enabled && result === 'verified',
    }, 'connection_tested');
  }

  async activate(actorUserId: string, environment: Environment, input: unknown) {
    const selected = this.requireEnvironment(environment);
    const enabled = activationBody(input);
    if (enabled) this.assertRuntimeGates(selected);
    const current = await this.requiredConfiguration(selected);
    if (enabled) this.assertStoredActivationFacts(selected, current);
    return this.write(actorUserId, current, { ...current, enabled },
      enabled ? 'activated' : 'deactivated',
      { auditMetadata: { authorizationIntent: ACTIVATION_AUTHORIZATION } });
  }

  /**
   * Replaces the selected environment's credential. Verification is cleared and
   * the environment is disabled; no provider call or dispatch path is touched.
   */
  async rotate(actorUserId: string, environment: Environment, input: unknown) {
    const selected = this.requireEnvironment(environment);
    const apiKey = rotationBody(input);
    const current = await this.requiredConfiguration(selected);
    const ciphertext = encryptVoiceCredential(this.requireKey(), selected, apiKey);
    return this.write(actorUserId, current, {
      ...current, ciphertext, enabled: false, checkedAt: null, checkResult: null,
    }, 'credentials_rotated', { auditMetadata: { reason: 'credential_rotation' } });
  }

  /** Re-encrypts stored ciphertext with no secret in, or returned from, the request. */
  async reencrypt(actorUserId: string, environment: Environment, input: unknown) {
    const selected = this.requireEnvironment(environment);
    strictBody(input, [], 'Re-encryption request');
    const currentKey = this.requireKey();
    if (!this.previousKey) {
      throw new ServiceUnavailableException(
        'Previous voice credential encryption key is unavailable.',
      );
    }
    if (currentKey.equals(this.previousKey)) {
      throw new ConflictException('The previous and current encryption keys are identical.');
    }
    const current = await this.requiredConfiguration(selected);
    let plaintext: string;
    try {
      plaintext = decryptVoiceCredential(this.previousKey, selected, current.ciphertext);
    } catch {
      throw new ConflictException(
        'Stored credential cannot be decrypted with the previous key and environment.',
      );
    }
    const ciphertext = encryptVoiceCredential(currentKey, selected, plaintext);
    return this.write(actorUserId, current, { ...current, ciphertext },
      'credentials_reencrypted', {
        incrementVersion: false,
        auditMetadata: { keyFingerprint: keyFingerprint(currentKey) },
      });
  }

  private requireEnvironment(value: Environment): Environment {
    if (!isVoiceEnvironment(value)) throw new BadRequestException('Invalid voice provider environment.');
    return value;
  }

  private requireKey(): Buffer {
    if (!this.key) throw new ServiceUnavailableException('Voice credential encryption is unavailable.');
    return this.key;
  }

  private assertRuntimeGates(environment: Environment): void {
    if (this.emergencyStop) {
      throw new ServiceUnavailableException('Voice provider activation is halted by the emergency stop.');
    }
    if (environment === 'PRODUCTION' && !this.productionAuthorized) {
      throw new ServiceUnavailableException('Production voice activation is not authorized.');
    }
  }

  private assertStoredActivationFacts(environment: Environment, current: Configuration): void {
    const blockers = this.deriveReadiness(environment, current).reasons
      .filter((item) => item.code !== 'DISABLED');
    if (blockers.length > 0) {
      const first = blockers[0]!;
      if (first.code === 'EMERGENCY_STOP' || first.code === 'PRODUCTION_GATE_DISABLED') {
        throw new ServiceUnavailableException(first.message);
      }
      throw new ConflictException(first.message);
    }
  }

  private deriveReadiness(environment: Environment, row?: Configuration): Readiness {
    const reasons: ReadinessReason[] = [];
    if (this.emergencyStop) reasons.push(reason('EMERGENCY_STOP'));
    if (environment === 'PRODUCTION' && !this.productionAuthorized) {
      reasons.push(reason('PRODUCTION_GATE_DISABLED'));
    }
    if (!row) {
      reasons.push(reason('NOT_CONFIGURED'));
      return {
        ready: false,
        configured: false,
        keyDecryptable: false,
        verified: false,
        verificationTimePresent: false,
        voiceNumberValid: false,
        enabled: false,
        productionAuthorized: environment !== 'PRODUCTION' || this.productionAuthorized,
        emergencyStop: this.emergencyStop,
        reasons,
      };
    }

    const keyDecryptable = this.key
      ? canDecryptVoiceCredential(this.key, environment, row.ciphertext)
      : false;
    const verified = row.checkResult === 'verified';
    const hasVerificationTime = verificationTimePresent(row.checkedAt);
    const voiceNumberValid = isProviderVoiceNumber(row.voiceNumber);
    if (!this.key) reasons.push(reason('KEY_UNAVAILABLE'));
    else if (!keyDecryptable) reasons.push(reason('CREDENTIAL_UNDECRYPTABLE'));
    if (!verified) reasons.push(reason('NOT_VERIFIED'));
    if (!hasVerificationTime) reasons.push(reason('NO_VERIFICATION_TIME'));
    if (!voiceNumberValid) reasons.push(reason('VOICE_NUMBER_INVALID'));
    if (!row.enabled) reasons.push(reason('DISABLED'));

    return {
      ready: reasons.length === 0,
      configured: true,
      keyDecryptable,
      verified,
      verificationTimePresent: hasVerificationTime,
      voiceNumberValid,
      enabled: row.enabled,
      productionAuthorized: environment !== 'PRODUCTION' || this.productionAuthorized,
      emergencyStop: this.emergencyStop,
      reasons,
    };
  }

  private view(environment: Environment, row?: Configuration): VoiceProviderView {
    const readiness = this.deriveReadiness(environment, row);
    return {
      environment,
      username: row?.username ?? '',
      voiceNumber: row?.voiceNumber ?? '',
      keyPresent: Boolean(row),
      enabled: row?.enabled ?? false,
      checkedAt: row?.checkedAt ?? null,
      checkResult: row?.checkResult ?? null,
      version: row?.version ?? 0,
      voiceReady: readiness.ready,
      readiness,
    };
  }

  private async load(environment: Environment): Promise<Configuration | undefined> {
    const [row] = await this.db.$queryRaw<Configuration[]>`
      SELECT environment, username, voice_number AS "voiceNumber", ciphertext, enabled,
             checked_at AS "checkedAt", check_result AS "checkResult", version
      FROM voice_provider_configurations WHERE environment = ${environment}
    `;
    return row;
  }

  private async requiredConfiguration(environment: Environment): Promise<Configuration> {
    const row = await this.load(environment);
    if (!row) throw new ConflictException('Save the provider configuration first.');
    return row;
  }

  private async write(
    actorUserId: string,
    previous: Configuration | undefined,
    next: Configuration,
    action: AuditAction,
    options: WriteOptions = {},
  ) {
    const written = previous && options.incrementVersion !== false
      ? { ...next, version: previous.version + 1 }
      : next;
    const metadata = {
      environment: written.environment,
      before: previous ? this.auditSnapshot(previous) : null,
      after: this.auditSnapshot(written),
      credentialsReplaced: !previous || previous.ciphertext !== written.ciphertext,
      ...(options.auditMetadata ?? {}),
    };
    if (!isSafeAuditMetadata(metadata)) {
      throw new Error('Refusing to write unsafe voice provider audit metadata.');
    }
    await this.db.$transaction(async (tx) => {
      const { environment, username, voiceNumber, ciphertext, enabled, checkedAt, checkResult } = written;
      const affected = previous
        ? options.incrementVersion === false
          ? await tx.$executeRaw`
              UPDATE voice_provider_configurations SET username = ${username}, voice_number = ${voiceNumber},
                ciphertext = ${ciphertext}, enabled = ${enabled}, checked_at = ${checkedAt},
                check_result = ${checkResult}, version = ${next.version}
              WHERE environment = ${environment} AND version = ${previous.version}
            `
          : await tx.$executeRaw`
              UPDATE voice_provider_configurations SET username = ${username}, voice_number = ${voiceNumber},
                ciphertext = ${ciphertext}, enabled = ${enabled}, checked_at = ${checkedAt},
                check_result = ${checkResult}, version = version + 1
              WHERE environment = ${environment} AND version = ${previous.version}
            `
        : await tx.$executeRaw`
            INSERT INTO voice_provider_configurations (environment, username, voice_number, ciphertext)
            VALUES (${environment}, ${username}, ${voiceNumber}, ${ciphertext})
            ON CONFLICT (environment) DO NOTHING
          `;
      if (affected !== 1) throw new ConflictException('Configuration changed. Reload and retry.');
      await tx.identityAuditEvent.create({ data: {
        actorUserId,
        action: `platform.voice_provider.${action}`,
        outcome: 'SUCCESS',
        metadata,
      } });
    });
    return this.view(written.environment, written);
  }

  private auditSnapshot(row: Configuration) {
    return {
      enabled: row.enabled,
      verification: row.checkResult,
      version: row.version,
    };
  }
}

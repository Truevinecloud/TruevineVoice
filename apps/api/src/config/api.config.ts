import { optionalEnv, optionalIntEnv, requireEnv } from '@truevine/shared';

/**
 * API configuration, resolved once at start-up from the environment.
 *
 * Configuration is validated eagerly so that a missing or malformed variable
 * fails the boot immediately with an actionable message, instead of surfacing
 * later as a confusing runtime error.
 */
export interface ApiConfig {
  readonly host: string;
  readonly port: number;
  readonly environment: string;
  readonly version: string;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  /** Milliseconds allowed per dependency while answering `GET /health`. */
  readonly healthTimeoutMs: number;
  readonly serviceName: string;
  readonly audioStorage?: {
    readonly bucket: string;
    readonly region: string;
    readonly endpoint?: string;
    readonly forcePathStyle?: boolean;
  } | null;
  readonly audioTtsRegion?: string | null;
  /**
   * Optional local synthetic callback ingress for loopback test clients.
   *
   * When null/absent, the synthetic callback route returns 404. When present,
   * `keyFile` points to a base64url-encoded 32-byte credential and
   * `bodyLimitBytes` caps the request body size.
   */
  readonly localSyntheticCallback?: {
    readonly keyFile: string;
    readonly bodyLimitBytes: number;
  } | null;
  /**
   * Base64-encoded 32-byte AES-256-GCM key for payment-provider credentials.
   *
   * Required in production. Null in development/test means the payment
   * configuration endpoints refuse credential writes with a clear 503 rather
   * than falling back to a hard-coded key.
   */
  readonly paymentCredentialEncryptionKey?: string | null;
  /**
   * Base64-encoded 32-byte AES-256-GCM key for email-provider credentials
   * saved from the Super Admin console. `EMAIL_PROVIDER_ENCRYPTION_KEY` when
   * set, otherwise the payment credential key above (the same bootstrap
   * secret, already mandatory in production). Null outside production when
   * neither is set, in which case email credential writes fail closed.
   */
  readonly emailCredentialEncryptionKey?: string | null;
  /**
   * Whether the owner-approved legal documents have been published (fixture
   * banners removed). Readiness reporting only: the registration gate itself
   * remains `PUBLIC_REGISTRATION_ENABLED`. Defaults to false.
   */
  readonly legalDocumentsApproved?: boolean;
  /**
   * Whether public self-registration is switched on. Defaults to false:
   * registration stays closed until approved legal documents are published
   * and production email delivery is verified. Existing sign-in is unaffected.
   */
  readonly publicRegistrationEnabled: boolean;
  /**
   * Explicit tenant boundary for MTN sandbox payment acceptance in a
   * production process. It is intentionally not inferred from an organization
   * name or from a customer-supplied request field.
   */
  readonly mtnSandboxOrganizationId?: string | null;
}

export const API_SERVICE_NAME = 'truevine-voice-api';

/**
 * Validates the credential-encryption key without ever echoing its value.
 *
 * A 32-byte key is exactly 44 base64 characters with one padding byte. Rejecting
 * anything else at boot prevents a truncated key from producing ciphertext that
 * cannot be decrypted after a restart.
 */
function readPaymentCredentialEncryptionKey(
  environment: string,
  env: NodeJS.ProcessEnv,
): string | null {
  const value = optionalEnv('PAYMENT_CREDENTIAL_ENCRYPTION_KEY', '', env).trim();

  if (value.length === 0) {
    if (environment === 'production') {
      throw new Error(
        'Missing required environment variable "PAYMENT_CREDENTIAL_ENCRYPTION_KEY". ' +
          'Payment-provider credentials cannot be stored without it.',
      );
    }
    return null;
  }

  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    throw new Error('PAYMENT_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }

  const decoded = Buffer.from(value, 'base64');
  if (decoded.length !== 32) {
    throw new Error('PAYMENT_CREDENTIAL_ENCRYPTION_KEY must decode to exactly 32 bytes.');
  }

  return value;
}

/**
 * Email-provider credential key. An explicit
 * `EMAIL_PROVIDER_ENCRYPTION_KEY` wins; otherwise the already-validated
 * payment credential key is reused, so email credential storage works in
 * production with the bootstrap secret that already must exist. The override
 * is validated the same way and never echoed.
 */
function readEmailCredentialEncryptionKey(
  env: NodeJS.ProcessEnv,
  paymentCredentialEncryptionKey: string | null,
): string | null {
  const value = optionalEnv('EMAIL_PROVIDER_ENCRYPTION_KEY', '', env).trim();
  if (value.length === 0) return paymentCredentialEncryptionKey;

  if (!/^[A-Za-z0-9+/]{43}=$/.test(value) || Buffer.from(value, 'base64').length !== 32) {
    throw new Error('EMAIL_PROVIDER_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return value;
}

/**
 * Extracts the database name from a PostgreSQL connection string.
 *
 * The connection string itself is never returned or logged: it carries the
 * password. Only the database component is extracted, because that is the piece
 * an operator needs to confirm which database a process is actually using.
 *
 * @throws Error when the value is not a usable connection string.
 */
export function databaseNameOf(connectionString: string): string {
  let parsed: URL;

  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL is not a valid connection string.');
  }

  let name: string;
  try {
    name = decodeURIComponent(parsed.pathname.replace(/^\//, '')).trim();
  } catch {
    throw new Error('DATABASE_URL contains a malformed database name.');
  }

  if (name.length === 0) {
    throw new Error('DATABASE_URL must name a database, for example "...:5432/truevine_voice".');
  }

  return name;
}

/**
 * Refuses to boot when the selected database is not the expected one.
 *
 * `EXPECTED_DATABASE_NAME` is how a local QA launcher pins the database it
 * intends to use. Without it, an environment variable that failed to apply is
 * invisible: the API connects to the default development database, the QA
 * account does not exist there, and sign-in fails with `invalid_credentials`,
 * which is indistinguishable from a wrong password.
 *
 * The error names both databases and never the connection string.
 */
function assertExpectedDatabase(databaseName: string, env: NodeJS.ProcessEnv): void {
  const expected = optionalEnv('EXPECTED_DATABASE_NAME', '', env).trim();

  if (expected.length === 0 || expected === databaseName) return;

  throw new Error(
    `Refusing to start: DATABASE_URL selects database "${databaseName}" but ` +
      `EXPECTED_DATABASE_NAME is "${expected}". ` +
      'Point DATABASE_URL at the intended database, or unset EXPECTED_DATABASE_NAME.',
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readMtnSandboxOrganizationId(env: NodeJS.ProcessEnv): string | null {
  const value = optionalEnv('MTN_SANDBOX_ORGANIZATION_ID', '', env).trim();
  if (value.length === 0) {
    return null;
  }
  if (!UUID.test(value)) {
    throw new Error('MTN_SANDBOX_ORGANIZATION_ID must be a valid UUID when configured.');
  }
  return value.toLowerCase();
}

/** Reads and validates configuration from `env`. */
export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const environment = optionalEnv('NODE_ENV', 'development', env);
  const databaseUrl = requireEnv('DATABASE_URL', env);
  const databaseName = databaseNameOf(databaseUrl);
  assertExpectedDatabase(databaseName, env);
  const audioBucket = optionalEnv('AUDIO_STORAGE_BUCKET', '', env).trim();
  const audioStorageRegion = optionalEnv('AUDIO_STORAGE_REGION', '', env).trim();
  const audioStorageEndpoint = optionalEnv('AUDIO_STORAGE_ENDPOINT', '', env).trim();
  const audioPathStyle = optionalEnv('AUDIO_STORAGE_FORCE_PATH_STYLE', '', env).trim();
  const audioTtsRegion = optionalEnv('AUDIO_TTS_REGION', '', env).trim();

  if (audioBucket && !audioStorageRegion) {
    throw new Error('AUDIO_STORAGE_REGION is required when AUDIO_STORAGE_BUCKET is configured.');
  }
  if (!audioBucket && (audioStorageRegion || audioStorageEndpoint || audioPathStyle)) {
    throw new Error('AUDIO_STORAGE_BUCKET is required to configure audio object storage.');
  }
  if (audioPathStyle && !['true', 'false'].includes(audioPathStyle.toLowerCase())) {
    throw new Error('AUDIO_STORAGE_FORCE_PATH_STYLE must be true or false.');
  }

  const paymentCredentialEncryptionKey = readPaymentCredentialEncryptionKey(environment, env);
  const mtnSandboxOrganizationId = readMtnSandboxOrganizationId(env);

  return Object.freeze({
    host: optionalEnv('API_HOST', '0.0.0.0', env),
    port: optionalIntEnv('API_PORT', 3001, env),
    environment,
    version: optionalEnv('APP_VERSION', '0.1.0', env),
    databaseUrl,
    redisUrl: requireEnv('REDIS_URL', env),
    healthTimeoutMs: optionalIntEnv('HEALTH_CHECK_TIMEOUT_MS', 2_000, env),
    serviceName: API_SERVICE_NAME,
    audioStorage: audioBucket
      ? Object.freeze({
          bucket: audioBucket,
          region: audioStorageRegion,
          ...(audioStorageEndpoint ? { endpoint: audioStorageEndpoint } : {}),
          ...(audioPathStyle ? { forcePathStyle: audioPathStyle.toLowerCase() === 'true' } : {}),
        })
      : null,
    audioTtsRegion: audioTtsRegion || null,
    localSyntheticCallback: null,
    paymentCredentialEncryptionKey,
    emailCredentialEncryptionKey: readEmailCredentialEncryptionKey(
      env,
      paymentCredentialEncryptionKey,
    ),
    legalDocumentsApproved:
      optionalEnv('LEGAL_DOCUMENTS_APPROVED', '', env).trim().toLowerCase() === 'true',
    publicRegistrationEnabled:
      optionalEnv('PUBLIC_REGISTRATION_ENABLED', '', env).trim().toLowerCase() === 'true',
    mtnSandboxOrganizationId,
  });
}

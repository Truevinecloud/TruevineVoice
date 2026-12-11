/**
 * Resolves which sender actually delivers a message.
 *
 * Precedence (documented in docs/runbooks/email-providers.md):
 *
 * 1. The active database-managed provider for the runtime environment
 *    (TEST outside production, PRODUCTION in production), when one exists.
 *    Its credentials are decrypted per send; a decryption failure throws
 *    (fail closed) rather than silently falling back, because quietly
 *    sending through a different provider than the operator activated is a
 *    worse failure than a loud one.
 * 2. Otherwise the legacy environment transport
 *    (`EMAIL_TRANSPORT`/`EMAIL_ENDPOINT`/`EMAIL_AUTHORIZATION_HEADER`),
 *    exactly as before this module existed.
 *
 * Sender instances are cached per configuration version, so credential
 * rotation (which bumps the version) takes effect without a restart.
 */

import { Inject, Injectable } from '@nestjs/common';
import {
  createEmailSender,
  HttpEmailSender,
  ResendHttpEmailSender,
  SmtpEmailSender,
  type EmailSender,
} from '@truevine/messaging';

import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import {
  EmailCredentialCipherUnavailableError,
  type EmailCredentialCipher,
} from './email-credential-cipher.js';
import {
  isSmtpProviderKey,
  transportOf,
  type EmailProviderEnvironment,
} from './email-provider.contracts.js';
import type { EmailProviderConfigurationRecord, EmailProviderStore } from './email-providers.store.js';
import { EMAIL_CREDENTIAL_CIPHER, EMAIL_PROVIDER_STORE } from './tokens.js';

export interface ResolvedEmailSender {
  readonly sender: EmailSender;
  /** Display snapshot used in delivery logs; never contains a secret. */
  readonly label: string;
  readonly providerKey: string;
  readonly transportLabel: string;
  readonly providerConfigurationId: string | null;
  readonly environment: EmailProviderEnvironment;
}

export type ConnectionTestOutcome =
  | { readonly ok: true; readonly senderVerified?: boolean }
  | { readonly ok: false; readonly code: string };

const SENDER_CACHE_TTL_MS = 60_000;

function legacyEmailSender(): EmailSender {
  return createEmailSender({
    transport: (process.env['EMAIL_TRANSPORT'] ?? 'none') as 'development' | 'http' | 'none',
    captureDirectory: process.env['EMAIL_CAPTURE_DIRECTORY'],
    endpoint: process.env['EMAIL_ENDPOINT'],
    authorizationHeader: process.env['EMAIL_AUTHORIZATION_HEADER'],
  });
}

@Injectable()
export class EmailProviderResolverService {
  readonly #cache = new Map<string, { readonly resolved: ResolvedEmailSender; readonly expiresAt: number }>();
  #legacy: ResolvedEmailSender | undefined;

  constructor(
    @Inject(EMAIL_PROVIDER_STORE) private readonly store: EmailProviderStore,
    @Inject(EMAIL_CREDENTIAL_CIPHER) private readonly cipher: EmailCredentialCipher,
    @Inject(APP_CONFIG) private readonly config: ApiConfig,
  ) {}

  runtimeEnvironment(): EmailProviderEnvironment {
    return this.config.environment === 'production' ? 'PRODUCTION' : 'TEST';
  }

  /**
   * The runtime half of the public-registration gate. Fail closed: a missing
   * row, or any store error, means registration stays closed. The deployment
   * flag (`PUBLIC_REGISTRATION_ENABLED`) is consulted by the caller first and
   * always takes precedence as the emergency disable.
   */
  async registrationRuntimeEnabled(): Promise<boolean> {
    try {
      const setting = await this.store.getRegistrationSetting();
      return setting?.enabled === true;
    } catch {
      return false;
    }
  }

  /** Decrypts a configuration's credentials. Throws (fail closed) on error. */
  decryptCredentials(record: EmailProviderConfigurationRecord): Readonly<Record<string, string>> {
    if (!record.credentialsCiphertext) {
      throw new Error('Email provider has no saved credentials.');
    }
    return this.cipher.decrypt(record.providerKey, record.environment, record.credentialsCiphertext);
  }

  /** Builds the adapter for a decrypted, active-or-test configuration. */
  buildSender(
    record: EmailProviderConfigurationRecord,
    credentials: Readonly<Record<string, string>>,
  ): EmailSender {
    const from = `${record.senderName} <${record.senderEmail}>`;
    if (isSmtpProviderKey(record.providerKey)) {
      return new SmtpEmailSender({
        host: record.smtpHost ?? '',
        port: record.smtpPort ?? 587,
        security: (record.smtpSecurity as 'TLS' | 'STARTTLS' | 'NONE' | null) ?? 'STARTTLS',
        ...(record.smtpUsername !== null ? { username: record.smtpUsername } : {}),
        ...(credentials['password'] !== undefined ? { password: credentials['password'] } : {}),
        fromName: record.senderName,
        fromAddress: record.senderEmail,
        ...(record.replyToEmail !== null ? { replyTo: record.replyToEmail } : {}),
        timeoutMs: record.timeoutMs,
      });
    }
    if (record.providerKey === 'RESEND_HTTP') {
      return new ResendHttpEmailSender({
        ...(record.endpoint !== null ? { endpoint: record.endpoint } : {}),
        apiKey: credentials['apiKey'] ?? '',
        fromName: record.senderName,
        fromAddress: record.senderEmail,
        ...(record.replyToEmail !== null ? { replyTo: record.replyToEmail } : {}),
        timeoutMs: record.timeoutMs,
      });
    }
    return new HttpEmailSender({
      endpoint: record.endpoint ?? '',
      authorizationHeader: credentials['authorizationHeader'] ?? '',
      from,
      ...(record.replyToEmail !== null ? { replyTo: record.replyToEmail } : {}),
    });
  }

  /**
   * Tests a saved configuration's connection with the adapter's own
   * verification mechanism. Never sends mail. A custom-HTTP endpoint has no
   * standard ping, so reachability plus "not auth-rejected" is what is
   * reported — and said plainly in the outcome semantics.
   */
  async testConnection(record: EmailProviderConfigurationRecord): Promise<ConnectionTestOutcome> {
    const credentials = this.decryptCredentials(record);
    const sender = this.buildSender(record, credentials);

    if (sender instanceof SmtpEmailSender) {
      const result = await sender.verify();
      return result.ok ? { ok: true } : { ok: false, code: result.code };
    }
    if (sender instanceof ResendHttpEmailSender) {
      const result = await sender.verify();
      if (!result.ok) return { ok: false, code: result.code };
      return result.senderVerified === undefined
        ? { ok: true }
        : { ok: true, senderVerified: result.senderVerified };
    }

    // CUSTOM_HTTP: a GET probe. Any HTTP response proves reachability; an
    // auth rejection proves the credential is not accepted.
    try {
      const response = await fetch(record.endpoint ?? '', {
        method: 'GET',
        headers: {
          authorization: credentials['authorizationHeader'] ?? '',
        },
        signal: AbortSignal.timeout(record.timeoutMs),
      });
      if (response.status === 401 || response.status === 403) {
        return { ok: false, code: 'AUTH_FAILED' };
      }
      return { ok: true };
    } catch (error) {
      const name = error !== null && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;
      return { ok: false, code: name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'CONNECTION_FAILED' };
    }
  }

  async resolve(): Promise<ResolvedEmailSender> {
    const environment = this.runtimeEnvironment();
    const active = await this.store.findActive(environment);

    if (!active) {
      if (!this.#legacy) {
        this.#legacy = {
          sender: legacyEmailSender(),
          label: 'Environment configuration (legacy)',
          providerKey: 'ENVIRONMENT',
          transportLabel: (process.env['EMAIL_TRANSPORT'] ?? 'none').toUpperCase(),
          providerConfigurationId: null,
          environment,
        };
      }
      return this.#legacy;
    }

    const cacheKey = `${active.id}:${active.version}`;
    const cached = this.#cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.resolved;

    if (!this.cipher.available) {
      throw new EmailCredentialCipherUnavailableError();
    }
    const credentials = this.decryptCredentials(active);
    const resolved: ResolvedEmailSender = {
      sender: this.buildSender(active, credentials),
      label: `${active.displayName} (${active.providerKey})`,
      providerKey: active.providerKey,
      transportLabel: transportOf(active.providerKey),
      providerConfigurationId: active.id,
      environment: active.environment,
    };
    this.#cache.set(cacheKey, { resolved, expiresAt: Date.now() + SENDER_CACHE_TTL_MS });
    return resolved;
  }
}

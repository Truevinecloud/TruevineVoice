/**
 * Super Admin email-provider management service.
 *
 * Mirrors the payment-provider service posture: platform-scoped records,
 * encrypted credentials, masked views (field names + presence, never
 * values), optimistic concurrency, audited reads and writes, and errors
 * reduced to safe codes. Credentials are encrypted with
 * `EMAIL_CREDENTIAL_CIPHER` before the store ever sees them.
 *
 * Connection testing and test email are separate operations with separate
 * recorded outcomes: `VERIFIED` connection status never implies delivery,
 * and a test-email ACCEPTED is provider acceptance, not confirmed inbox
 * delivery.
 */

import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { assertKnownAuditAction, isSafeAuditMetadata, type AuditAction } from '@truevine/auth';
import type { PrismaClient } from '@truevine/database';
import {
  emailVerificationMessage,
  EmailTransportError,
  invitationMessage,
  passwordResetMessage,
  type EmailMessage,
} from '@truevine/messaging';

import type { AuditStore } from '../auth/auth.store.js';
import { AUDIT_STORE } from '../auth/tokens.js';
import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { DATABASE_CLIENT } from '../tokens.js';
import {
  EmailCredentialCipherUnavailableError,
  type EmailCredentialCipher,
} from '../email-delivery/email-credential-cipher.js';
import {
  EMAIL_CREDENTIAL_FIELDS,
  EMAIL_ENVIRONMENTS,
  EMAIL_OPTIONAL_TEMPLATES_COMING_SOON,
  EMAIL_PROVIDER_COMING_SOON,
  EMAIL_PROVIDER_KEYS,
  EMAIL_TEMPLATE_CONTRACTS,
  HTTP_PROVIDER_PRESETS,
  SMTP_PROVIDER_PRESETS,
  isEmailEnvironment,
  isEmailProviderKey,
  isSmtpProviderKey,
  transportOf,
  type EmailProviderEnvironment,
  type EmailProviderKey,
} from '../email-delivery/email-provider.contracts.js';
import { maskRecipient } from '../email-delivery/recording-email-sender.js';
import { EmailProviderResolverService } from '../email-delivery/email-provider-resolver.service.js';
import type {
  EmailDeliveryStatus,
  EmailProviderConfigurationRecord,
  EmailProviderStore,
} from '../email-delivery/email-providers.store.js';
import {
  EMAIL_CREDENTIAL_CIPHER,
  EMAIL_PROVIDER_STORE,
} from '../email-delivery/tokens.js';

const TEST_EMAIL_RATE_LIMIT_PER_HOUR = 5;
const MAX_RECIPIENT_LENGTH = 254;
const HISTORY_LIMIT = 100;

type IdentityAuditReader = Pick<PrismaClient, 'identityAuditEvent'>;

function invalid(code: string, message: string): never {
  throw new BadRequestException({ error: { code, message } });
}

function conflict(code: string, message: string): never {
  throw new ConflictException({ error: { code, message } });
}

function notFound(message = 'Email provider configuration not found.'): never {
  throw new NotFoundException({ error: { code: 'not_found', message } });
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function requireObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid('invalid_request', 'A request body is required.');
  }
  return value as Record<string, unknown>;
}

function requireOnlyKeys(body: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) invalid('invalid_request', 'The request contains an unknown field.');
  }
}

function requireString(
  value: unknown,
  code: string,
  message: string,
  maxLength: number,
): string {
  if (typeof value !== 'string') invalid(code, message);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength || hasControlCharacter(trimmed)) {
    invalid(code, message);
  }
  return trimmed;
}

function optionalString(
  value: unknown,
  code: string,
  message: string,
  maxLength: number,
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') invalid(code, message);
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLength || hasControlCharacter(trimmed)) invalid(code, message);
  return trimmed;
}

const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

function requireEmail(value: unknown, field: string): string {
  const email = requireString(value, `invalid_${field}`, `Provide a valid ${field} email address.`, MAX_RECIPIENT_LENGTH);
  if (!EMAIL_PATTERN.test(email)) invalid(`invalid_${field}`, `Provide a valid ${field} email address.`);
  return email;
}

function optionalEmail(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.trim().length === 0) return null;
  return requireEmail(value, field);
}

function requirePort(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 65535) {
    invalid('invalid_smtp_port', 'Provide an SMTP port between 1 and 65535.');
  }
  return value;
}

function requireTimeoutMs(value: unknown): number {
  if (value === undefined || value === null) return 10_000;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1_000 || value > 120_000) {
    invalid('invalid_timeout', 'Provide a timeout between 1000 and 120000 milliseconds.');
  }
  return value;
}

function requireSmtpSecurity(value: unknown): string {
  if (value === 'TLS' || value === 'STARTTLS' || value === 'NONE') return value;
  invalid('invalid_smtp_security', 'Select TLS, STARTTLS, or None.');
}

function requireHostname(value: unknown): string {
  const host = requireString(value, 'invalid_smtp_host', 'Provide the SMTP hostname.', 255);
  if (!/^[a-z0-9.-]+$/i.test(host) || host.startsWith('.') || host.includes('..')) {
    invalid('invalid_smtp_host', 'Provide a valid SMTP hostname without a scheme or port.');
  }
  return host;
}

function requireEndpoint(value: unknown): string {
  const raw = requireString(value, 'invalid_endpoint', 'Provide the provider HTTPS endpoint.', 512);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    invalid('invalid_endpoint', 'The endpoint must be an HTTPS URL.');
  }
  if (url.protocol !== 'https:') invalid('invalid_endpoint', 'The endpoint must use HTTPS.');
  if (url.username.length > 0 || url.password.length > 0) {
    invalid('invalid_endpoint', 'The endpoint must not contain credentials.');
  }
  if (url.search.length > 0 || url.hash.length > 0) {
    invalid('invalid_endpoint', 'The endpoint must not contain a query string or fragment.');
  }
  if (url.hostname.length === 0) invalid('invalid_endpoint', 'The endpoint must name a host.');
  const normalized = url.toString();
  if (!/^https:\/\/[^\s#?]+$/.test(normalized)) {
    invalid('invalid_endpoint', 'The endpoint must not contain a query string or fragment.');
  }
  return normalized;
}

function requireExpectedVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    invalid('invalid_request', 'Provide the configuration version you read.');
  }
  return value;
}

function optionalIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export type EmailProviderViewStatus =
  | 'NOT_CONFIGURED'
  | 'CONFIGURATION_SAVED'
  | 'CONNECTION_VERIFIED'
  | 'CONNECTION_FAILED'
  | 'SENDER_VERIFICATION_REQUIRED'
  | 'ACTIVE'
  | 'DISABLED';

export interface EmailProviderView {
  readonly id: string;
  readonly environment: EmailProviderEnvironment;
  readonly providerKey: EmailProviderKey;
  readonly displayName: string;
  readonly transport: string;
  readonly status: EmailProviderViewStatus;
  readonly configured: boolean;
  readonly enabled: boolean;
  readonly isActive: boolean;
  readonly smtpHost: string | null;
  readonly smtpPort: number | null;
  readonly smtpSecurity: string | null;
  readonly smtpUsernameConfigured: boolean;
  readonly endpoint: string | null;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly replyToEmail: string | null;
  readonly timeoutMs: number;
  readonly credentialFields: readonly { readonly name: string; readonly label: string; readonly secret: boolean; readonly present: boolean; readonly hint: string }[];
  readonly connectionStatus: string;
  readonly lastConnectionTestAt: string | null;
  readonly lastConnectionError: string | null;
  readonly lastTestEmailAt: string | null;
  readonly lastTestEmailStatus: string | null;
  readonly configuredAt: string | null;
  readonly activatedAt: string | null;
  readonly deactivatedAt: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly updatedBy: { readonly userId: string; readonly email: string };
  readonly activationBlockedReason: 'credentials_required' | 'connection_verification_required' | 'provider_disabled' | null;
  readonly guidance: string;
}

function viewFor(row: EmailProviderConfigurationRecord): EmailProviderView {
  const transport = transportOf(row.providerKey);
  const configured = row.credentialsCiphertext !== null && row.credentialFields.length > 0;
  const status: EmailProviderViewStatus = !row.enabled
    ? 'DISABLED'
    : row.isActive
      ? 'ACTIVE'
      : row.connectionStatus === 'FAILED'
        ? 'CONNECTION_FAILED'
        : row.connectionStatus === 'SENDER_VERIFICATION_REQUIRED'
          ? 'SENDER_VERIFICATION_REQUIRED'
          : row.connectionStatus === 'VERIFIED'
            ? 'CONNECTION_VERIFIED'
            : configured
              ? 'CONFIGURATION_SAVED'
              : 'NOT_CONFIGURED';

  const guidance = isSmtpProviderKey(row.providerKey)
    ? SMTP_PROVIDER_PRESETS[row.providerKey].guidance
    : HTTP_PROVIDER_PRESETS[row.providerKey].guidance;

  return {
    id: row.id,
    environment: row.environment,
    providerKey: row.providerKey,
    displayName: row.displayName,
    transport,
    status,
    configured,
    enabled: row.enabled,
    isActive: row.isActive,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecurity: row.smtpSecurity,
    smtpUsernameConfigured: row.smtpUsername !== null,
    endpoint: row.endpoint,
    senderName: row.senderName,
    senderEmail: row.senderEmail,
    replyToEmail: row.replyToEmail,
    timeoutMs: row.timeoutMs,
    credentialFields: EMAIL_CREDENTIAL_FIELDS[transport].map((field) => ({
      ...field,
      present: row.credentialFields.includes(field.name),
    })),
    connectionStatus: row.connectionStatus,
    lastConnectionTestAt: optionalIso(row.lastConnectionTestAt),
    lastConnectionError: row.lastConnectionError,
    lastTestEmailAt: optionalIso(row.lastTestEmailAt),
    lastTestEmailStatus: row.lastTestEmailStatus,
    configuredAt: optionalIso(row.configuredAt),
    activatedAt: optionalIso(row.activatedAt),
    deactivatedAt: optionalIso(row.deactivatedAt),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: { userId: row.updatedByUserId, email: row.updatedByEmail },
    activationBlockedReason: row.isActive
      ? null
      : !configured
        ? 'credentials_required'
        : !row.enabled
          ? 'provider_disabled'
          : row.connectionStatus !== 'VERIFIED'
            ? 'connection_verification_required'
            : null,
    guidance,
  };
}

interface ParsedConfigurationFields {
  readonly displayName: string;
  readonly smtpHost: string | null;
  readonly smtpPort: number | null;
  readonly smtpSecurity: string | null;
  readonly smtpUsername: string | null;
  readonly endpoint: string | null;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly replyToEmail: string | null;
  readonly timeoutMs: number;
}

function parseConfigurationFields(
  body: Record<string, unknown>,
  providerKey: EmailProviderKey,
): ParsedConfigurationFields {
  const displayName = requireString(body['displayName'], 'invalid_display_name', 'Provide a display name.', 80);
  const senderName = requireString(body['senderName'], 'invalid_sender_name', 'Provide the sender name.', 120);
  const senderEmail = requireEmail(body['senderEmail'], 'sender');
  const replyToEmail = optionalEmail(body['replyToEmail'], 'reply_to');
  const timeoutMs = requireTimeoutMs(body['timeoutMs']);

  if (isSmtpProviderKey(providerKey)) {
    return {
      displayName,
      smtpHost: requireHostname(body['smtpHost']),
      smtpPort: requirePort(body['smtpPort']),
      smtpSecurity: requireSmtpSecurity(body['smtpSecurity']),
      smtpUsername: optionalString(body['smtpUsername'], 'invalid_smtp_username', 'Provide a valid SMTP username.', 255),
      endpoint: null,
      senderName,
      senderEmail,
      replyToEmail,
      timeoutMs,
    };
  }

  return {
    displayName,
    smtpHost: null,
    smtpPort: null,
    smtpSecurity: null,
    smtpUsername: null,
    endpoint: requireEndpoint(body['endpoint']),
    senderName,
    senderEmail,
    replyToEmail,
    timeoutMs,
  };
}

function parseCredentials(
  body: Record<string, unknown>,
  providerKey: EmailProviderKey,
): Readonly<Record<string, string>> {
  const transport = transportOf(providerKey);
  const fields = EMAIL_CREDENTIAL_FIELDS[transport];
  const raw = requireObject(body['credentials'] ?? {});
  const allowed = new Set(fields.map((field) => field.name));
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) invalid('invalid_credentials', 'The credentials contain an unknown field.');
  }

  const values: Record<string, string> = {};
  for (const field of fields) {
    const value = raw[field.name];
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > 512 || hasControlCharacter(value)) {
      invalid('invalid_credentials', `Provide the ${field.label.toLowerCase()}.`);
    }
    values[field.name] = value;
  }
  return values;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function previewHtml(message: EmailMessage): string {
  const paragraphs = message.body
    .split(/\n{2,}/)
    .map((paragraph) => {
      const lines = paragraph
        .split('\n')
        .map((line) => {
          const escaped = escapeHtml(line);
          return /^https:\/\//.test(line.trim())
            ? `<a href="${escaped.trim()}">${escaped.trim()}</a>`
            : escaped;
        })
        .join('<br>');
      return `<p style="margin:0 0 14px;line-height:1.55">${lines}</p>`;
    })
    .join('\n');
  return (
    `<div style="font-family:Arial,sans-serif;background:#f4f7f5;padding:24px">` +
    `<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px;color:#12211c">` +
    `<p style="margin:0 0 18px;font-weight:700;font-size:18px">Truevine Voice</p>` +
    `<h1 style="margin:0 0 18px;font-size:20px">${escapeHtml(message.subject)}</h1>` +
    paragraphs +
    `</div></div>`
  );
}

function syntheticPreview(templateKey: string): EmailMessage {
  const to = 'user@example.com';
  switch (templateKey) {
    case 'email-verification':
      return emailVerificationMessage({
        to,
        verificationUrl: 'https://voice.example.invalid/verify-email?token=EXAMPLE-NOT-REAL',
        expiresInHours: 24,
      });
    case 'password-reset':
      return passwordResetMessage({
        to,
        resetUrl: 'https://voice.example.invalid/reset-password?token=EXAMPLE-NOT-REAL',
        expiresInMinutes: 60,
      });
    case 'organization-invitation':
      return invitationMessage({
        to,
        organizationName: 'Example Organization',
        role: 'Member',
        acceptUrl: 'https://voice.example.invalid/accept-invite?token=EXAMPLE-NOT-REAL',
        expiresInDays: 7,
      });
    default:
      return invalid('invalid_template', 'Unknown email template.');
  }
}

@Injectable()
export class EmailProvidersService {
  constructor(
    @Inject(EMAIL_PROVIDER_STORE) private readonly store: EmailProviderStore,
    @Inject(EMAIL_CREDENTIAL_CIPHER) private readonly cipher: EmailCredentialCipher,
    @Inject(EmailProviderResolverService) private readonly resolver: EmailProviderResolverService,
    @Inject(AUDIT_STORE) private readonly audit: AuditStore,
    @Inject(APP_CONFIG) private readonly config: ApiConfig,
    @Inject(DATABASE_CLIENT) private readonly database: IdentityAuditReader,
  ) {}

  async list(actorUserId: string): Promise<Record<string, unknown>> {
    const rows = await this.store.listProviders();
    await this.recordRead(actorUserId, 'platform.email_provider.configurations_viewed', {
      configurationCount: rows.length,
    });
    return {
      providers: rows.map(viewFor),
      smtpPresets: Object.entries(SMTP_PROVIDER_PRESETS).map(([key, preset]) => ({ key, ...preset })),
      httpPresets: Object.entries(HTTP_PROVIDER_PRESETS).map(([key, preset]) => ({ key, ...preset })),
      comingSoonProviders: EMAIL_PROVIDER_COMING_SOON,
    };
  }

  async create(actorUserId: string, rawBody: unknown): Promise<EmailProviderView> {
    const body = requireObject(rawBody);
    requireOnlyKeys(body, [
      'environment', 'providerKey', 'displayName', 'smtpHost', 'smtpPort', 'smtpSecurity',
      'smtpUsername', 'endpoint', 'senderName', 'senderEmail', 'replyToEmail', 'timeoutMs',
      'credentials',
    ]);

    if (!isEmailEnvironment(body['environment'])) {
      invalid('invalid_environment', 'Select TEST or PRODUCTION.');
    }
    if (!isEmailProviderKey(body['providerKey'])) {
      invalid('invalid_provider', 'Select a supported email provider.');
    }
    const environment = body['environment'] as EmailProviderEnvironment;
    const providerKey = body['providerKey'] as EmailProviderKey;
    const fields = parseConfigurationFields(body, providerKey);
    // Validate (and require encryption for) credentials before persisting
    // anything: a rejected credential set must not leave a half-created row.
    const credentialValues =
      body['credentials'] !== undefined ? parseCredentials(body, providerKey) : undefined;
    if (credentialValues !== undefined && !this.cipher.available) {
      throw new ServiceUnavailableException({
        error: {
          code: 'credential_encryption_unavailable',
          message:
            'Email-provider credential encryption is not configured. Set EMAIL_PROVIDER_ENCRYPTION_KEY (or PAYMENT_CREDENTIAL_ENCRYPTION_KEY) before saving credentials.',
        },
      });
    }
    const now = new Date();

    const created = await this.store.createProvider({
      environment,
      providerKey,
      ...fields,
      actorUserId,
      now,
      audit: {
        actorUserId,
        action: 'platform.email_provider.created',
        metadata: { providerKey, environment, displayName: fields.displayName },
      },
    });
    if (created.kind === 'name_conflict') {
      conflict('name_conflict', 'A provider with this display name already exists in this environment.');
    }
    if (created.kind !== 'saved') notFound();

    let record = created.record;
    if (credentialValues !== undefined) {
      record = await this.saveCredentialsRecord(actorUserId, record, credentialValues, 'platform.email_provider.created');
    }
    return viewFor(record);
  }

  async update(actorUserId: string, id: string, rawBody: unknown): Promise<EmailProviderView> {
    const existing = await this.requireProvider(id);
    const body = requireObject(rawBody);
    requireOnlyKeys(body, [
      'displayName', 'smtpHost', 'smtpPort', 'smtpSecurity', 'smtpUsername', 'endpoint',
      'senderName', 'senderEmail', 'replyToEmail', 'timeoutMs', 'expectedVersion',
    ]);
    const fields = parseConfigurationFields(body, existing.providerKey);
    const expectedVersion = requireExpectedVersion(body['expectedVersion']);

    const result = await this.store.updateProvider({
      id,
      ...fields,
      expectedVersion,
      actorUserId,
      audit: {
        actorUserId,
        action: 'platform.email_provider.configured',
        metadata: { providerConfigurationId: id, environment: existing.environment, providerKey: existing.providerKey },
      },
    });
    if (result.kind === 'not_found') notFound();
    if (result.kind === 'version_conflict') {
      conflict('version_conflict', 'This configuration changed since you loaded it. Reload before saving.');
    }
    if (result.kind === 'name_conflict') {
      conflict('name_conflict', 'A provider with this display name already exists in this environment.');
    }
    if (result.kind !== 'saved') notFound();
    return viewFor(result.record);
  }

  async rotateCredentials(actorUserId: string, id: string, rawBody: unknown): Promise<EmailProviderView> {
    const existing = await this.requireProvider(id);
    const body = requireObject(rawBody);
    requireOnlyKeys(body, ['credentials', 'expectedVersion', 'clearCredentials']);
    const expectedVersion = requireExpectedVersion(body['expectedVersion']);

    const clearing = body['clearCredentials'] === true;
    if (clearing && body['credentials'] !== undefined) {
      invalid('invalid_credentials', 'Provide either new credentials or clearCredentials, not both.');
    }
    const record = clearing
      ? await this.clearCredentialsRecord(actorUserId, existing, expectedVersion)
      : await this.saveCredentialsRecord(
          actorUserId,
          existing,
          parseCredentials(body, existing.providerKey),
          'platform.email_provider.credentials_rotated',
          expectedVersion,
        );
    return viewFor(record);
  }

  async setEnabled(actorUserId: string, id: string, rawBody: unknown): Promise<EmailProviderView> {
    const existing = await this.requireProvider(id);
    const body = requireObject(rawBody);
    requireOnlyKeys(body, ['enabled']);
    if (typeof body['enabled'] !== 'boolean') invalid('invalid_request', 'Provide enabled as true or false.');
    const enabled = body['enabled'];

    const result = await this.store.setEnabled({
      id,
      enabled,
      actorUserId,
      audit: {
        actorUserId,
        action: 'platform.email_provider.enabled_changed',
        metadata: { providerConfigurationId: id, environment: existing.environment, providerKey: existing.providerKey, enabled },
      },
    });
    if (result.kind === 'not_found') notFound();
    if (result.kind === 'active_conflict') {
      conflict('active_conflict', 'Deactivate this provider before disabling it.');
    }
    if (result.kind !== 'saved') notFound();
    return viewFor(result.record);
  }

  async setActive(actorUserId: string, id: string, rawBody: unknown): Promise<EmailProviderView> {
    const existing = await this.requireProvider(id);
    const body = requireObject(rawBody);
    requireOnlyKeys(body, ['active']);
    if (typeof body['active'] !== 'boolean') invalid('invalid_activation', 'Provide active as true or false.');
    const active = body['active'];

    const result = await this.store.setActive({
      id,
      active,
      actorUserId,
      now: new Date(),
      audit: {
        actorUserId,
        action: active ? 'platform.email_provider.activated' : 'platform.email_provider.deactivated',
        metadata: { providerConfigurationId: id, environment: existing.environment, providerKey: existing.providerKey },
      },
    });
    switch (result.kind) {
      case 'not_found':
        notFound();
        break;
      case 'missing_credentials':
        conflict('credentials_required', 'Save credentials before activating this provider.');
        break;
      case 'disabled':
        conflict('provider_disabled', 'Enable this provider before activating it.');
        break;
      case 'not_verified':
        conflict('connection_verification_required', 'Test the connection successfully before activating this provider.');
        break;
      default:
        return viewFor(result.record);
    }
  }

  async testConnection(actorUserId: string, id: string): Promise<{
    readonly ok: boolean;
    readonly code: string;
    readonly connectionStatus: string;
    readonly provider: EmailProviderView;
  }> {
    const existing = await this.requireProvider(id);
    const at = new Date();

    if (!existing.credentialsCiphertext || existing.credentialFields.length === 0) {
      return { ok: false, code: 'NOT_CONFIGURED', connectionStatus: existing.connectionStatus, provider: viewFor(existing) };
    }

    let status: 'VERIFIED' | 'FAILED' | 'SENDER_VERIFICATION_REQUIRED';
    let code: string;
    try {
      const outcome = await this.resolver.testConnection(existing);
      if (outcome.ok && outcome.senderVerified === false) {
        status = 'SENDER_VERIFICATION_REQUIRED';
        code = 'SENDER_VERIFICATION_REQUIRED';
      } else if (outcome.ok) {
        status = 'VERIFIED';
        code = 'OK';
      } else {
        status = 'FAILED';
        code = outcome.code;
      }
    } catch {
      status = 'FAILED';
      code = 'CREDENTIALS_UNREADABLE';
    }

    await this.store.recordConnectionTest({
      id,
      status,
      errorCode: status === 'VERIFIED' ? null : code,
      at,
      audit: {
        actorUserId,
        action: 'platform.email_provider.connection_tested',
        metadata: {
          providerConfigurationId: id,
          environment: existing.environment,
          providerKey: existing.providerKey,
          connectionStatus: status,
          failureCode: status === 'VERIFIED' ? null : code,
        },
      },
    });

    const updated = await this.requireProvider(id);
    return { ok: status === 'VERIFIED', code, connectionStatus: status, provider: viewFor(updated) };
  }

  async sendTestEmail(actorUserId: string, id: string, rawBody: unknown): Promise<{
    readonly ok: boolean;
    readonly code: string;
    readonly status: 'ACCEPTED' | 'FAILED';
    readonly providerMessageRef: string | null;
    readonly provider: EmailProviderView;
  }> {
    const existing = await this.requireProvider(id);
    const body = requireObject(rawBody);
    requireOnlyKeys(body, ['recipient', 'confirm']);
    if (body['confirm'] !== true) {
      invalid('confirmation_required', 'Confirm the test email recipient before sending.');
    }
    const recipient = requireEmail(body['recipient'], 'recipient');
    const at = new Date();

    const recent = await this.store.countTestEmailsSince(id, new Date(at.getTime() - 60 * 60 * 1_000));
    if (recent >= TEST_EMAIL_RATE_LIMIT_PER_HOUR) {
      throw new HttpException(
        { error: { code: 'test_email_rate_limited', message: 'Too many test emails for this provider in the last hour.' } },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const logBase = {
      providerConfigurationId: id,
      providerKey: existing.providerKey,
      providerLabel: `${existing.displayName} (${existing.providerKey})`,
      environment: existing.environment,
      workflow: 'test-email',
      recipientMasked: maskRecipient(recipient),
      transport: transportOf(existing.providerKey),
      retryCount: 0,
    };

    let code = 'OK';
    let status: 'ACCEPTED' | 'FAILED' = 'ACCEPTED';
    let providerMessageRef: string | null = null;
    try {
      if (!existing.credentialsCiphertext) throw new EmailTransportError('NOT_CONFIGURED');
      const credentials = this.resolver.decryptCredentials(existing);
      const sender = this.resolver.buildSender(existing, credentials);
      const receipt = await sender.send({
        template: 'test-email',
        to: recipient,
        subject: 'Truevine Voice email configuration test',
        body: [
          'This test email was sent from the Super Admin email provider settings.',
          '',
          'If you received it, the provider accepted a message from Truevine Voice. Provider acceptance is not a guarantee of inbox placement.',
          '',
          'No action is required.',
        ].join('\n'),
      });
      providerMessageRef = receipt.providerMessageRef ?? null;
    } catch (error) {
      status = 'FAILED';
      code = error instanceof EmailTransportError ? error.code : 'PROVIDER_ERROR';
    }

    await this.store.insertDeliveryLog({
      ...logBase,
      status,
      providerMessageRef,
      failureReason: status === 'FAILED' ? code : null,
    }).catch(() => undefined);

    await this.store.recordTestEmail({
      id,
      status,
      at,
      audit: {
        actorUserId,
        action: 'platform.email_provider.test_email_sent',
        metadata: {
          providerConfigurationId: id,
          environment: existing.environment,
          providerKey: existing.providerKey,
          outcome: status,
          failureCode: status === 'FAILED' ? code : null,
        },
      },
    });

    const updated = await this.requireProvider(id);
    return { ok: status === 'ACCEPTED', code, status, providerMessageRef, provider: viewFor(updated) };
  }

  async readiness(actorUserId: string): Promise<Record<string, unknown>> {
    await this.recordRead(actorUserId, 'platform.email_provider.readiness_viewed', {});
    const environment = this.resolver.runtimeEnvironment();
    const active = await this.store.findActive(environment);
    const legacyTransport = (process.env['EMAIL_TRANSPORT'] ?? 'none').trim().toLowerCase();
    const setting = await this.safeRegistrationSetting();
    const runtimeEnabled = setting?.enabled === true;

    const emailConfigured = active !== undefined;
    const connectionVerified = active?.connectionStatus === 'VERIFIED';
    const deliveryVerified = active?.lastTestEmailStatus === 'ACCEPTED';
    const legalDocumentsApproved = this.config.legalDocumentsApproved === true;
    const publicRegistrationEnabled = this.config.publicRegistrationEnabled === true;
    const emailReady = emailConfigured && connectionVerified && deliveryVerified;

    return {
      environment,
      activeSource: active ? 'DATABASE' : legacyTransport !== 'none' ? 'ENVIRONMENT' : 'NONE',
      activeProvider: active
        ? { id: active.id, displayName: active.displayName, providerKey: active.providerKey, environment: active.environment }
        : null,
      checks: {
        emailProviderConfigured: emailConfigured,
        emailConnectionVerified: connectionVerified,
        emailSenderReady: emailConfigured,
        emailDeliveryVerified: deliveryVerified,
        legalDocumentsApproved,
        publicRegistrationEnabled,
        runtimeRegistrationEnabled: runtimeEnabled,
        registrationEffectiveEnabled: publicRegistrationEnabled && runtimeEnabled,
      },
      emailReady,
      prerequisitesMet: emailReady && legalDocumentsApproved,
      registrationReady: emailReady && legalDocumentsApproved && publicRegistrationEnabled && runtimeEnabled,
    };
  }

  /**
   * Registration-management view: effective state, both gates, the
   * prerequisites, and machine-readable blockers for enabling. The
   * deployment flag is reported, never changed, from here.
   */
  async registrationSettings(actorUserId: string): Promise<Record<string, unknown>> {
    await this.recordRead(actorUserId, 'platform.email_provider.readiness_viewed', {
      section: 'registration_settings',
    });
    const setting = await this.safeRegistrationSetting();
    return this.registrationView(setting);
  }

  /**
   * Enables or disables the runtime registration gate.
   *
   * Disabling is always allowed (it only closes registration further).
   * Enabling requires explicit confirmation and every prerequisite: the
   * deployment flag on, legal documents approved, and an active provider
   * whose connection is verified and whose test email was accepted. The
   * deployment flag remains the emergency disable above this setting.
   */
  async setRegistrationEnabled(actorUserId: string, rawBody: unknown): Promise<Record<string, unknown>> {
    const body = requireObject(rawBody);
    requireOnlyKeys(body, ['enabled', 'confirm', 'expectedVersion']);
    if (typeof body['enabled'] !== 'boolean') invalid('invalid_request', 'Provide enabled as true or false.');
    if (body['confirm'] !== true) {
      invalid('confirmation_required', 'Confirm this registration change before applying it.');
    }
    const expectedVersion = body['expectedVersion'];
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
      invalid('invalid_request', 'Provide the registration setting version you read.');
    }
    const enabled = body['enabled'];

    const current = await this.safeRegistrationSetting();
    const currentVersion = current?.version ?? 0;
    if (currentVersion !== expectedVersion) {
      conflict('version_conflict', 'Registration settings changed since you loaded them. Reload before saving.');
    }

    if (enabled) {
      if (this.config.publicRegistrationEnabled !== true) {
        conflict(
          'deployment_gate_disabled',
          'Public registration is disabled by deployment configuration. Set PUBLIC_REGISTRATION_ENABLED in the deployment environment first; this console cannot override it.',
        );
      }
      if (this.config.legalDocumentsApproved !== true) {
        conflict(
          'legal_documents_not_approved',
          'Owner-approved legal documents are not in effect. Approve and publish the Terms of Service and Privacy Policy before opening registration.',
        );
      }
      const bits = await this.emailReadinessBits();
      if (!bits.emailReady) {
        conflict(
          'email_not_ready',
          'Activate an email provider, verify its connection, and send a successful test email before enabling registration.',
        );
      }
    }

    const result = await this.store.setRegistrationSetting({
      enabled,
      expectedVersion: currentVersion,
      actorUserId,
      now: new Date(),
      audit: {
        actorUserId,
        action: 'platform.registration_settings.updated',
        metadata: { enabled, previousEnabled: current?.enabled ?? false, version: currentVersion },
      },
    });
    if (result.kind === 'version_conflict') {
      conflict('version_conflict', 'Registration settings changed since you loaded them. Reload before saving.');
    }
    return this.registrationView(result.record);
  }

  private async safeRegistrationSetting() {
    try {
      return await this.store.getRegistrationSetting();
    } catch {
      return undefined;
    }
  }

  private async emailReadinessBits() {
    const active = await this.store.findActive(this.resolver.runtimeEnvironment());
    const emailConfigured = active !== undefined;
    const connectionVerified = active?.connectionStatus === 'VERIFIED';
    const deliveryVerified = active?.lastTestEmailStatus === 'ACCEPTED';
    return {
      active,
      emailConfigured,
      connectionVerified,
      deliveryVerified,
      emailReady: emailConfigured && connectionVerified && deliveryVerified,
    };
  }

  private async registrationView(
    setting: Awaited<ReturnType<EmailProvidersService['safeRegistrationSetting']>>,
  ): Promise<Record<string, unknown>> {
    const bits = await this.emailReadinessBits();
    const deploymentGateEnabled = this.config.publicRegistrationEnabled === true;
    const legalDocumentsApproved = this.config.legalDocumentsApproved === true;
    const runtimeEnabled = setting?.enabled === true;
    const blockers: string[] = [];
    if (!deploymentGateEnabled) blockers.push('deployment_gate_disabled');
    if (!legalDocumentsApproved) blockers.push('legal_documents_not_approved');
    if (!bits.emailReady) blockers.push('email_not_ready');

    return {
      deploymentGateEnabled,
      legalDocumentsApproved,
      runtimeEnabled,
      effectiveEnabled: deploymentGateEnabled && runtimeEnabled,
      version: setting?.version ?? 0,
      updatedAt: setting ? setting.updatedAt.toISOString() : null,
      updatedByUserId: setting?.updatedByUserId ?? null,
      activeProvider: bits.active
        ? {
            id: bits.active.id,
            displayName: bits.active.displayName,
            providerKey: bits.active.providerKey,
            environment: bits.active.environment,
          }
        : null,
      checks: {
        emailProviderConfigured: bits.emailConfigured,
        emailConnectionVerified: bits.connectionVerified,
        emailSenderReady: bits.emailConfigured,
        emailDeliveryVerified: bits.deliveryVerified,
        emailReady: bits.emailReady,
        legalDocumentsApproved,
        deploymentGateEnabled,
      },
      senderVerificationStatus: bits.active?.connectionStatus ?? 'NOT_CONFIGURED',
      canEnable: blockers.length === 0 && !runtimeEnabled,
      blockers,
    };
  }

  async templates(actorUserId: string): Promise<Record<string, unknown>> {
    await this.recordRead(actorUserId, 'platform.email_provider.configurations_viewed', { section: 'templates' });
    const settings = await this.store.listTemplateSettings();
    return {
      templates: EMAIL_TEMPLATE_CONTRACTS.map((contract) => {
        const preview = syntheticPreview(contract.key);
        return {
          ...contract,
          enabled: settings[contract.key] ?? true,
          version: 1,
          subject: preview.subject,
          textBody: preview.body,
          htmlBody: previewHtml(preview),
          variables: previewVariables(contract.key),
        };
      }),
      comingSoon: EMAIL_OPTIONAL_TEMPLATES_COMING_SOON,
    };
  }

  async setTemplateEnabled(actorUserId: string, templateKey: string, rawBody: unknown): Promise<{ readonly template: string; readonly enabled: boolean }> {
    const contract = EMAIL_TEMPLATE_CONTRACTS.find((entry) => entry.key === templateKey);
    if (!contract) notFound('Email template not found.');
    if (contract.mandatory) {
      conflict('template_mandatory', 'Mandatory security email templates cannot be disabled.');
    }
    const body = requireObject(rawBody);
    requireOnlyKeys(body, ['enabled']);
    if (typeof body['enabled'] !== 'boolean') invalid('invalid_request', 'Provide enabled as true or false.');

    await this.store.setTemplateEnabled(templateKey, body['enabled'], actorUserId, {
      actorUserId,
      action: 'platform.email_provider.template_updated',
      metadata: { template: templateKey, enabled: body['enabled'] },
    });
    return { template: templateKey, enabled: body['enabled'] };
  }

  async deliveryLogs(actorUserId: string, query: {
    readonly status?: string;
    readonly workflow?: string;
    readonly environment?: string;
    readonly search?: string;
    readonly page?: string;
    readonly take?: string;
  }): Promise<Record<string, unknown>> {
    const status = query.status !== undefined && isDeliveryStatus(query.status) ? query.status : undefined;
    if (query.status !== undefined && status === undefined) {
      invalid('invalid_status', 'Select a valid delivery status filter.');
    }
    const environment =
      query.environment !== undefined && isEmailEnvironment(query.environment) ? query.environment : undefined;
    if (query.environment !== undefined && environment === undefined) {
      invalid('invalid_environment', 'Select TEST or PRODUCTION.');
    }
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const take = Math.min(100, Math.max(1, Number.parseInt(query.take ?? '25', 10) || 25));

    await this.recordRead(actorUserId, 'platform.email_provider.delivery_logs_viewed', {
      ...(status !== undefined ? { status } : {}),
      ...(query.workflow !== undefined ? { workflow: query.workflow } : {}),
      page,
    });

    const { total, rows } = await this.store.listDeliveryLogs({
      status,
      workflow: query.workflow,
      environment,
      search: query.search,
      take,
      skip: (page - 1) * take,
    });
    return {
      total,
      page,
      take,
      rows: rows.map((row) => ({
        id: row.id,
        at: row.createdAt.toISOString(),
        workflow: row.workflow,
        recipientMasked: row.recipientMasked,
        providerLabel: row.providerLabel,
        providerKey: row.providerKey,
        environment: row.environment,
        status: row.status,
        transport: row.transport,
        retryCount: row.retryCount,
        providerMessageRef: row.providerMessageRef,
        failureReason: row.failureReason,
      })),
    };
  }

  async history(actorUserId: string, id: string): Promise<readonly Record<string, unknown>[]> {
    await this.requireProvider(id);
    await this.recordRead(actorUserId, 'platform.email_provider.configuration_viewed', { providerConfigurationId: id, section: 'history' });
    const events = await this.database.identityAuditEvent.findMany({
      where: { action: { startsWith: 'platform.email_provider.' } },
      orderBy: { occurredAt: 'desc' },
      take: 500,
    });
    const safeKeys = new Set([
      'providerConfigurationId', 'environment', 'providerKey', 'credentialFields',
      'enabled', 'connectionStatus', 'failureCode', 'outcome', 'template', 'status', 'workflow', 'page',
    ]);
    return events
      .filter((event) => {
        const metadata = event.metadata as Record<string, unknown> | null;
        return metadata?.['providerConfigurationId'] === id;
      })
      .slice(0, HISTORY_LIMIT)
      .map((event) => {
        const metadata = (event.metadata ?? {}) as Record<string, unknown>;
        const sanitized: Record<string, unknown> = {};
        for (const key of Object.keys(metadata)) {
          if (safeKeys.has(key)) sanitized[key] = metadata[key];
        }
        return {
          action: event.action,
          outcome: event.outcome,
          at: event.occurredAt.toISOString(),
          actorUserId: event.actorUserId,
          metadata: sanitized,
        };
      });
  }

  private async requireProvider(id: string): Promise<EmailProviderConfigurationRecord> {
    const row = await this.store.findProvider(id);
    if (!row) notFound();
    return row;
  }

  private async saveCredentialsRecord(
    actorUserId: string,
    existing: EmailProviderConfigurationRecord,
    values: Readonly<Record<string, string>>,
    action: 'platform.email_provider.created' | 'platform.email_provider.credentials_rotated',
    expectedVersion?: number,
  ): Promise<EmailProviderConfigurationRecord> {
    if (!this.cipher.available) {
      throw new ServiceUnavailableException({
        error: {
          code: 'credential_encryption_unavailable',
          message:
            'Email-provider credential encryption is not configured. Set EMAIL_PROVIDER_ENCRYPTION_KEY (or PAYMENT_CREDENTIAL_ENCRYPTION_KEY) before saving credentials.',
        },
      });
    }

    const credentialFields = Object.keys(values);
    let ciphertext: string;
    try {
      ciphertext = this.cipher.encrypt(existing.providerKey, existing.environment, values);
    } catch (error) {
      if (error instanceof EmailCredentialCipherUnavailableError) {
        throw new ServiceUnavailableException({
          error: { code: 'credential_encryption_unavailable', message: 'Email-provider credential encryption is not configured.' },
        });
      }
      throw error;
    }

    const result = await this.store.saveCredentials({
      id: existing.id,
      credentialsCiphertext: ciphertext,
      credentialFields,
      expectedVersion: expectedVersion ?? existing.version,
      actorUserId,
      now: new Date(),
      audit: {
        actorUserId,
        action,
        metadata: {
          providerConfigurationId: existing.id,
          environment: existing.environment,
          providerKey: existing.providerKey,
          credentialFields,
        },
      },
    });
    if (result.kind === 'not_found') notFound();
    if (result.kind === 'active_conflict') {
      conflict('active_conflict', 'Deactivate this provider before rotating its credentials.');
    }
    if (result.kind === 'version_conflict') {
      conflict('version_conflict', 'This configuration changed since you loaded it. Reload before saving.');
    }
    if (result.kind !== 'saved') notFound();
    return result.record;
  }

  private async clearCredentialsRecord(
    actorUserId: string,
    existing: EmailProviderConfigurationRecord,
    expectedVersion: number,
  ): Promise<EmailProviderConfigurationRecord> {
    const result = await this.store.saveCredentials({
      id: existing.id,
      credentialsCiphertext: null,
      credentialFields: [],
      expectedVersion,
      actorUserId,
      now: new Date(),
      audit: {
        actorUserId,
        action: 'platform.email_provider.credentials_rotated',
        metadata: {
          providerConfigurationId: existing.id,
          environment: existing.environment,
          providerKey: existing.providerKey,
          credentialFields: [] as string[],
          credentialsCleared: true,
        },
      },
    });
    if (result.kind === 'not_found') notFound();
    if (result.kind === 'active_conflict') {
      conflict('active_conflict', 'Deactivate this provider before clearing its credentials.');
    }
    if (result.kind === 'version_conflict') {
      conflict('version_conflict', 'This configuration changed since you loaded it. Reload before saving.');
    }
    if (result.kind !== 'saved') notFound();
    return result.record;
  }

  private async recordRead(
    actorUserId: string,
    action: AuditAction,
    metadata: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    assertKnownAuditAction(action);
    if (!isSafeAuditMetadata(metadata)) {
      throw new Error('Refusing to write unsafe email-provider audit metadata.');
    }
    await this.audit.recordIdentity({ actorUserId, action, outcome: 'SUCCESS', metadata });
  }
}

function isDeliveryStatus(value: string): value is EmailDeliveryStatus {
  return value === 'ACCEPTED' || value === 'FAILED' || value === 'NOT_SENT';
}

function previewVariables(templateKey: string): readonly string[] {
  switch (templateKey) {
    case 'email-verification':
      return ['verificationUrl (example.invalid in preview)'];
    case 'password-reset':
      return ['resetUrl (example.invalid in preview)', 'expiresInMinutes'];
    case 'organization-invitation':
      return ['organizationName', 'role', 'acceptUrl (example.invalid in preview)', 'expiresInDays'];
    default:
      return [];
  }
}

export { EMAIL_ENVIRONMENTS, EMAIL_PROVIDER_KEYS };

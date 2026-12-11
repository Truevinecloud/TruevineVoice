/**
 * Persistence contract for Super Admin email-provider management.
 *
 * The interface carries ciphertext, never a plaintext credential. Encryption
 * and validation happen in the service, so a different store cannot
 * accidentally persist a clear-text value by implementing this contract.
 *
 * Mutations that must be audited take the audit event with them. The Prisma
 * implementation writes the configuration row and the identity audit row in
 * one transaction: a saved credential set without its audit event is not an
 * acceptable outcome (same rule as payment providers).
 */

import type {
  EmailProviderEnvironment,
  EmailProviderKey,
} from './email-provider.contracts.js';

export type EmailConnectionStatus = 'UNVERIFIED' | 'VERIFIED' | 'FAILED' | 'SENDER_VERIFICATION_REQUIRED';
export type EmailTestStatus = 'ACCEPTED' | 'FAILED';
export type EmailDeliveryStatus = 'ACCEPTED' | 'FAILED' | 'NOT_SENT';

export interface EmailProviderConfigurationRecord {
  readonly id: string;
  readonly environment: EmailProviderEnvironment;
  readonly providerKey: EmailProviderKey;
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
  /** AES-256-GCM envelope, including nonce, tag and ciphertext. */
  readonly credentialsCiphertext: string | null;
  /** Credential field names only; never a value. */
  readonly credentialFields: readonly string[];
  readonly enabled: boolean;
  readonly isActive: boolean;
  readonly connectionStatus: string;
  readonly lastConnectionTestAt: Date | null;
  readonly lastConnectionError: string | null;
  readonly lastTestEmailAt: Date | null;
  readonly lastTestEmailStatus: string | null;
  readonly configuredAt: Date | null;
  readonly activatedAt: Date | null;
  readonly deactivatedAt: Date | null;
  readonly version: number;
  readonly createdByUserId: string;
  readonly updatedByUserId: string;
  readonly updatedByEmail: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ProviderConfigurationFields {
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

export type EmailProviderAuditAction =
  | 'platform.email_provider.created'
  | 'platform.email_provider.configured'
  | 'platform.email_provider.credentials_rotated'
  | 'platform.email_provider.activated'
  | 'platform.email_provider.deactivated'
  | 'platform.email_provider.enabled_changed'
  | 'platform.email_provider.connection_tested'
  | 'platform.email_provider.test_email_sent'
  | 'platform.email_provider.template_updated'
  | 'platform.registration_settings.updated';

export interface EmailProviderAudit {
  readonly actorUserId: string;
  readonly action: EmailProviderAuditAction;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface CreateEmailProviderInput extends ProviderConfigurationFields {
  readonly environment: EmailProviderEnvironment;
  readonly providerKey: EmailProviderKey;
  readonly displayName: string;
  readonly actorUserId: string;
  readonly now: Date;
  readonly audit: EmailProviderAudit;
}

export interface UpdateEmailProviderInput extends ProviderConfigurationFields {
  readonly id: string;
  readonly displayName: string;
  readonly expectedVersion: number;
  readonly actorUserId: string;
  readonly audit: EmailProviderAudit;
}

export interface SaveEmailCredentialsInput {
  readonly id: string;
  /** Null clears the credential set (only allowed while inactive). */
  readonly credentialsCiphertext: string | null;
  readonly credentialFields: readonly string[];
  readonly expectedVersion: number;
  readonly actorUserId: string;
  readonly now: Date;
  readonly audit: EmailProviderAudit;
}

export interface SetEmailProviderActiveInput {
  readonly id: string;
  readonly active: boolean;
  readonly actorUserId: string;
  readonly now: Date;
  readonly audit: EmailProviderAudit;
}

export interface SetEmailProviderEnabledInput {
  readonly id: string;
  readonly enabled: boolean;
  readonly actorUserId: string;
  readonly audit: EmailProviderAudit;
}

export type EmailProviderWriteResult =
  | { readonly kind: 'saved'; readonly record: EmailProviderConfigurationRecord }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'version_conflict' }
  | { readonly kind: 'name_conflict' }
  /** The row is active; credential/enablement changes must deactivate first. */
  | { readonly kind: 'active_conflict' };

export type SetEmailProviderActiveResult =
  | { readonly kind: 'updated'; readonly record: EmailProviderConfigurationRecord }
  | { readonly kind: 'unchanged'; readonly record: EmailProviderConfigurationRecord }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'missing_credentials' }
  | { readonly kind: 'not_verified' }
  | { readonly kind: 'disabled' };

export interface RecordConnectionTestInput {
  readonly id: string;
  readonly status: EmailConnectionStatus;
  /** Sanitized failure code (e.g. AUTH_FAILED), never provider detail. */
  readonly errorCode: string | null;
  readonly at: Date;
  readonly audit?: EmailProviderAudit;
}

export interface RecordTestEmailInput {
  readonly id: string;
  readonly status: EmailTestStatus;
  readonly at: Date;
  readonly audit: EmailProviderAudit;
}

export interface EmailDeliveryLogInput {
  readonly providerConfigurationId: string | null;
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly environment: EmailProviderEnvironment;
  readonly workflow: string;
  readonly recipientMasked: string;
  readonly status: EmailDeliveryStatus;
  readonly transport: string;
  readonly retryCount: number;
  readonly providerMessageRef: string | null;
  readonly failureReason: string | null;
}

export interface EmailDeliveryLogRecord extends EmailDeliveryLogInput {
  readonly id: string;
  readonly createdAt: Date;
}

export interface EmailDeliveryLogQuery {
  readonly status?: EmailDeliveryStatus;
  readonly workflow?: string;
  readonly environment?: EmailProviderEnvironment;
  /** Matched against the masked recipient / domain, never a full address. */
  readonly search?: string;
  readonly take: number;
  readonly skip: number;
}

export interface PlatformRegistrationSettingRecord {
  readonly id: string;
  readonly enabled: boolean;
  readonly version: number;
  readonly updatedByUserId: string | null;
  readonly updatedAt: Date;
}

export interface SetRegistrationSettingInput {
  readonly enabled: boolean;
  /** Current row version, or 0 when no row exists yet. */
  readonly expectedVersion: number;
  readonly actorUserId: string;
  readonly now: Date;
  readonly audit: EmailProviderAudit;
}

export type SetRegistrationSettingResult =
  | { readonly kind: 'saved'; readonly record: PlatformRegistrationSettingRecord }
  | { readonly kind: 'version_conflict' };

export interface EmailProviderStore {
  listProviders(): Promise<readonly EmailProviderConfigurationRecord[]>;
  findProvider(id: string): Promise<EmailProviderConfigurationRecord | undefined>;
  findActive(environment: EmailProviderEnvironment): Promise<EmailProviderConfigurationRecord | undefined>;
  createProvider(input: CreateEmailProviderInput): Promise<EmailProviderWriteResult>;
  updateProvider(input: UpdateEmailProviderInput): Promise<EmailProviderWriteResult>;
  saveCredentials(input: SaveEmailCredentialsInput): Promise<EmailProviderWriteResult>;
  setActive(input: SetEmailProviderActiveInput): Promise<SetEmailProviderActiveResult>;
  setEnabled(input: SetEmailProviderEnabledInput): Promise<EmailProviderWriteResult>;
  recordConnectionTest(input: RecordConnectionTestInput): Promise<boolean>;
  recordTestEmail(input: RecordTestEmailInput): Promise<boolean>;
  insertDeliveryLog(input: EmailDeliveryLogInput): Promise<void>;
  listDeliveryLogs(query: EmailDeliveryLogQuery): Promise<{ readonly total: number; readonly rows: readonly EmailDeliveryLogRecord[] }>;
  countTestEmailsSince(providerConfigurationId: string, since: Date): Promise<number>;
  listTemplateSettings(): Promise<Readonly<Record<string, boolean>>>;
  setTemplateEnabled(template: string, enabled: boolean, actorUserId: string, audit: EmailProviderAudit): Promise<void>;
  getRegistrationSetting(): Promise<PlatformRegistrationSettingRecord | undefined>;
  setRegistrationSetting(input: SetRegistrationSettingInput): Promise<SetRegistrationSettingResult>;
}

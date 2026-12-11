/**
 * Prisma implementation of the email-provider store.
 *
 * Follows the payment-provider store: configuration row + identity audit row
 * commit in one transaction, optimistic concurrency via `version`, and the
 * partial unique index (one active configuration per environment) as the
 * final word on activation races.
 */

import { Inject, Injectable } from '@nestjs/common';
import { assertKnownAuditAction, isSafeAuditMetadata } from '@truevine/auth';
import type { Prisma, PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import type {
  EmailProviderEnvironment,
  EmailProviderKey,
} from './email-provider.contracts.js';
import type {
  CreateEmailProviderInput,
  EmailDeliveryLogInput,
  EmailDeliveryLogQuery,
  EmailDeliveryLogRecord,
  EmailProviderAudit,
  EmailProviderConfigurationRecord,
  EmailProviderStore,
  EmailProviderWriteResult,
  PlatformRegistrationSettingRecord,
  RecordConnectionTestInput,
  RecordTestEmailInput,
  SaveEmailCredentialsInput,
  SetEmailProviderActiveInput,
  SetEmailProviderActiveResult,
  SetEmailProviderEnabledInput,
  SetRegistrationSettingInput,
  SetRegistrationSettingResult,
  UpdateEmailProviderInput,
} from './email-providers.store.js';

type EmailProviderClient = Pick<
  PrismaClient,
  'emailProviderConfiguration' | 'emailDeliveryLog' | 'emailTemplateSetting' | 'identityAuditEvent' | 'platformRegistrationSetting'
>;

/** Singleton id of the public-registration runtime setting row. */
const REGISTRATION_SETTING_ID = 'public_registration';

type EmailProviderDatabase = EmailProviderClient & {
  $transaction<T>(work: (tx: EmailProviderClient) => Promise<T>): Promise<T>;
};

interface ConfigurationRow {
  readonly id: string;
  readonly environment: string;
  readonly providerKey: string;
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
  readonly credentialsCiphertext: string | null;
  readonly credentialFields: string[];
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
  readonly updatedBy: { readonly email: string };
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const CONFIGURATION_SELECT = {
  id: true,
  environment: true,
  providerKey: true,
  displayName: true,
  smtpHost: true,
  smtpPort: true,
  smtpSecurity: true,
  smtpUsername: true,
  endpoint: true,
  senderName: true,
  senderEmail: true,
  replyToEmail: true,
  timeoutMs: true,
  credentialsCiphertext: true,
  credentialFields: true,
  enabled: true,
  isActive: true,
  connectionStatus: true,
  lastConnectionTestAt: true,
  lastConnectionError: true,
  lastTestEmailAt: true,
  lastTestEmailStatus: true,
  configuredAt: true,
  activatedAt: true,
  deactivatedAt: true,
  version: true,
  createdByUserId: true,
  updatedByUserId: true,
  updatedBy: { select: { email: true } },
  createdAt: true,
  updatedAt: true,
} as const;

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { readonly code?: unknown }).code === 'P2002'
  );
}

function toRegistrationRecord(row: {
  readonly id: string;
  readonly enabled: boolean;
  readonly version: number;
  readonly updatedByUserId: string | null;
  readonly updatedAt: Date;
}): PlatformRegistrationSettingRecord {
  return {
    id: row.id,
    enabled: row.enabled,
    version: row.version,
    updatedByUserId: row.updatedByUserId,
    updatedAt: row.updatedAt,
  };
}

function toRecord(row: ConfigurationRow): EmailProviderConfigurationRecord {
  return {
    id: row.id,
    environment: row.environment as EmailProviderEnvironment,
    providerKey: row.providerKey as EmailProviderKey,
    displayName: row.displayName,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpSecurity: row.smtpSecurity,
    smtpUsername: row.smtpUsername,
    endpoint: row.endpoint,
    senderName: row.senderName,
    senderEmail: row.senderEmail,
    replyToEmail: row.replyToEmail,
    timeoutMs: row.timeoutMs,
    credentialsCiphertext: row.credentialsCiphertext,
    credentialFields: row.credentialFields,
    enabled: row.enabled,
    isActive: row.isActive,
    connectionStatus: row.connectionStatus,
    lastConnectionTestAt: row.lastConnectionTestAt,
    lastConnectionError: row.lastConnectionError,
    lastTestEmailAt: row.lastTestEmailAt,
    lastTestEmailStatus: row.lastTestEmailStatus,
    configuredAt: row.configuredAt,
    activatedAt: row.activatedAt,
    deactivatedAt: row.deactivatedAt,
    version: row.version,
    createdByUserId: row.createdByUserId,
    updatedByUserId: row.updatedByUserId,
    updatedByEmail: row.updatedBy.email,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

@Injectable()
export class PrismaEmailProviderStore implements EmailProviderStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: EmailProviderDatabase) {}

  async listProviders(): Promise<readonly EmailProviderConfigurationRecord[]> {
    const rows = await this.prisma.emailProviderConfiguration.findMany({
      select: CONFIGURATION_SELECT,
      orderBy: [{ environment: 'asc' }, { displayName: 'asc' }],
    });
    return rows.map((row: unknown) => toRecord(row as ConfigurationRow));
  }

  async findProvider(id: string): Promise<EmailProviderConfigurationRecord | undefined> {
    const row = await this.prisma.emailProviderConfiguration.findUnique({
      where: { id },
      select: CONFIGURATION_SELECT,
    });
    return row ? toRecord(row as ConfigurationRow) : undefined;
  }

  async findActive(
    environment: EmailProviderEnvironment,
  ): Promise<EmailProviderConfigurationRecord | undefined> {
    const row = await this.prisma.emailProviderConfiguration.findFirst({
      where: { environment, isActive: true },
      select: CONFIGURATION_SELECT,
    });
    return row ? toRecord(row as ConfigurationRow) : undefined;
  }

  async createProvider(input: CreateEmailProviderInput): Promise<EmailProviderWriteResult> {
    const audit = this.auditData(input.actorUserId, input.audit);
    try {
      return await this.prisma.$transaction<EmailProviderWriteResult>(async (tx) => {
        const created = await tx.emailProviderConfiguration.create({
          data: {
            environment: input.environment,
            providerKey: input.providerKey,
            displayName: input.displayName,
            smtpHost: input.smtpHost,
            smtpPort: input.smtpPort,
            smtpSecurity: input.smtpSecurity,
            smtpUsername: input.smtpUsername,
            endpoint: input.endpoint,
            senderName: input.senderName,
            senderEmail: input.senderEmail,
            replyToEmail: input.replyToEmail,
            timeoutMs: input.timeoutMs,
            createdByUserId: input.actorUserId,
            updatedByUserId: input.actorUserId,
          },
          select: CONFIGURATION_SELECT,
        });
        await tx.identityAuditEvent.create({ data: audit });
        return { kind: 'saved', record: toRecord(created as ConfigurationRow) };
      });
    } catch (error) {
      if (isUniqueViolation(error)) return { kind: 'name_conflict' };
      throw error;
    }
  }

  async updateProvider(input: UpdateEmailProviderInput): Promise<EmailProviderWriteResult> {
    const audit = this.auditData(input.actorUserId, input.audit);
    try {
      return await this.prisma.$transaction<EmailProviderWriteResult>(async (tx) => {
        const existing = await tx.emailProviderConfiguration.findUnique({
          where: { id: input.id },
          select: { version: true },
        });
        if (!existing) return { kind: 'not_found' };
        if (existing.version !== input.expectedVersion) return { kind: 'version_conflict' };

        const result = await tx.emailProviderConfiguration.updateMany({
          where: { id: input.id, version: input.expectedVersion },
          data: {
            displayName: input.displayName,
            smtpHost: input.smtpHost,
            smtpPort: input.smtpPort,
            smtpSecurity: input.smtpSecurity,
            smtpUsername: input.smtpUsername,
            endpoint: input.endpoint,
            senderName: input.senderName,
            senderEmail: input.senderEmail,
            replyToEmail: input.replyToEmail,
            timeoutMs: input.timeoutMs,
            version: { increment: 1 },
            updatedByUserId: input.actorUserId,
          },
        });
        if (result.count !== 1) return { kind: 'version_conflict' };

        const updated = await tx.emailProviderConfiguration.findUniqueOrThrow({
          where: { id: input.id },
          select: CONFIGURATION_SELECT,
        });
        await tx.identityAuditEvent.create({ data: audit });
        return { kind: 'saved', record: toRecord(updated as ConfigurationRow) };
      });
    } catch (error) {
      if (isUniqueViolation(error)) return { kind: 'name_conflict' };
      throw error;
    }
  }

  async saveCredentials(input: SaveEmailCredentialsInput): Promise<EmailProviderWriteResult> {
    const audit = this.auditData(input.actorUserId, input.audit);
    return this.prisma.$transaction<EmailProviderWriteResult>(async (tx) => {
      const existing = await tx.emailProviderConfiguration.findUnique({
        where: { id: input.id },
        select: { version: true, isActive: true },
      });
      if (!existing) return { kind: 'not_found' };
      if (existing.isActive) return { kind: 'active_conflict' };
      if (existing.version !== input.expectedVersion) return { kind: 'version_conflict' };

      const result = await tx.emailProviderConfiguration.updateMany({
        where: { id: input.id, isActive: false, version: input.expectedVersion },
        data: {
          credentialsCiphertext: input.credentialsCiphertext,
          credentialFields: [...input.credentialFields],
          configuredAt: input.credentialsCiphertext === null ? null : input.now,
          // Rotating or clearing credentials invalidates any earlier
          // connection verification: the new secret has not been tested.
          connectionStatus: 'UNVERIFIED',
          lastConnectionTestAt: null,
          lastConnectionError: null,
          version: { increment: 1 },
          updatedByUserId: input.actorUserId,
        },
      });
      if (result.count !== 1) {
        const current = await tx.emailProviderConfiguration.findUnique({
          where: { id: input.id },
          select: { isActive: true },
        });
        return current?.isActive ? { kind: 'active_conflict' } : { kind: 'version_conflict' };
      }

      const updated = await tx.emailProviderConfiguration.findUniqueOrThrow({
        where: { id: input.id },
        select: CONFIGURATION_SELECT,
      });
      await tx.identityAuditEvent.create({ data: audit });
      return { kind: 'saved', record: toRecord(updated as ConfigurationRow) };
    });
  }

  async setActive(input: SetEmailProviderActiveInput): Promise<SetEmailProviderActiveResult> {
    const audit = this.auditData(input.actorUserId, input.audit);
    try {
      return await this.prisma.$transaction<SetEmailProviderActiveResult>(async (tx) => {
        const existing = await tx.emailProviderConfiguration.findUnique({
          where: { id: input.id },
          select: CONFIGURATION_SELECT,
        });
        if (!existing) return { kind: 'not_found' };
        const current = toRecord(existing as ConfigurationRow);

        if (input.active) {
          if (!current.credentialsCiphertext || current.credentialFields.length === 0) {
            return { kind: 'missing_credentials' };
          }
          if (!current.enabled) return { kind: 'disabled' };
          if (current.connectionStatus !== 'VERIFIED') return { kind: 'not_verified' };
          if (current.isActive) return { kind: 'unchanged', record: current };

          // One active sender per environment: deactivate the incumbent in
          // the same transaction so there is no window with two, or zero
          // when one was live.
          await tx.emailProviderConfiguration.updateMany({
            where: { environment: current.environment, isActive: true, id: { not: current.id } },
            data: {
              isActive: false,
              deactivatedAt: input.now,
              activatedAt: null,
              version: { increment: 1 },
              updatedByUserId: input.actorUserId,
            },
          });

          const result = await tx.emailProviderConfiguration.updateMany({
            where: { id: current.id, isActive: false },
            data: {
              isActive: true,
              activatedAt: input.now,
              deactivatedAt: null,
              version: { increment: 1 },
              updatedByUserId: input.actorUserId,
            },
          });
          if (result.count !== 1) {
            const fresh = await tx.emailProviderConfiguration.findUniqueOrThrow({
              where: { id: current.id },
              select: CONFIGURATION_SELECT,
            });
            return { kind: 'unchanged', record: toRecord(fresh as ConfigurationRow) };
          }
        } else {
          if (!current.isActive) return { kind: 'unchanged', record: current };

          const result = await tx.emailProviderConfiguration.updateMany({
            where: { id: current.id, isActive: true },
            data: {
              isActive: false,
              deactivatedAt: input.now,
              activatedAt: null,
              version: { increment: 1 },
              updatedByUserId: input.actorUserId,
            },
          });
          if (result.count !== 1) return { kind: 'unchanged', record: current };
        }

        const updated = await tx.emailProviderConfiguration.findUniqueOrThrow({
          where: { id: current.id },
          select: CONFIGURATION_SELECT,
        });
        await tx.identityAuditEvent.create({ data: audit });
        return { kind: 'updated', record: toRecord(updated as ConfigurationRow) };
      });
    } catch (error) {
      // A concurrent activation won the partial-unique-index race. Report the
      // winning state instead of a 500 when this row ended up active anyway.
      if (input.active && isUniqueViolation(error)) {
        const fresh = await this.findProvider(input.id);
        if (fresh?.isActive) return { kind: 'unchanged', record: fresh };
      }
      throw error;
    }
  }

  async setEnabled(input: SetEmailProviderEnabledInput): Promise<EmailProviderWriteResult> {
    const audit = this.auditData(input.actorUserId, input.audit);
    return this.prisma.$transaction<EmailProviderWriteResult>(async (tx) => {
      const existing = await tx.emailProviderConfiguration.findUnique({
        where: { id: input.id },
        select: { isActive: true, enabled: true },
      });
      if (!existing) return { kind: 'not_found' };
      if (!input.enabled && existing.isActive) return { kind: 'active_conflict' };
      if (existing.enabled === input.enabled) {
        const record = await tx.emailProviderConfiguration.findUniqueOrThrow({
          where: { id: input.id },
          select: CONFIGURATION_SELECT,
        });
        return { kind: 'saved', record: toRecord(record as ConfigurationRow) };
      }

      await tx.emailProviderConfiguration.updateMany({
        where: { id: input.id },
        data: {
          enabled: input.enabled,
          version: { increment: 1 },
          updatedByUserId: input.actorUserId,
        },
      });
      const updated = await tx.emailProviderConfiguration.findUniqueOrThrow({
        where: { id: input.id },
        select: CONFIGURATION_SELECT,
      });
      await tx.identityAuditEvent.create({ data: audit });
      return { kind: 'saved', record: toRecord(updated as ConfigurationRow) };
    });
  }

  async recordConnectionTest(input: RecordConnectionTestInput): Promise<boolean> {
    const audit =
      input.audit !== undefined ? this.auditData(input.audit.actorUserId, input.audit) : undefined;
    return this.prisma.$transaction<boolean>(async (tx) => {
      const result = await tx.emailProviderConfiguration.updateMany({
        where: { id: input.id },
        data: {
          connectionStatus: input.status,
          lastConnectionTestAt: input.at,
          lastConnectionError: input.errorCode,
          version: { increment: 1 },
        },
      });
      if (result.count !== 1) return false;
      if (audit !== undefined) await tx.identityAuditEvent.create({ data: audit });
      return true;
    });
  }

  async recordTestEmail(input: RecordTestEmailInput): Promise<boolean> {
    const audit = this.auditData(input.audit.actorUserId, input.audit);
    return this.prisma.$transaction<boolean>(async (tx) => {
      const result = await tx.emailProviderConfiguration.updateMany({
        where: { id: input.id },
        data: {
          lastTestEmailAt: input.at,
          lastTestEmailStatus: input.status,
          version: { increment: 1 },
        },
      });
      if (result.count !== 1) return false;
      await tx.identityAuditEvent.create({ data: audit });
      return true;
    });
  }

  async insertDeliveryLog(input: EmailDeliveryLogInput): Promise<void> {
    await this.prisma.emailDeliveryLog.create({
      data: {
        providerConfigurationId: input.providerConfigurationId,
        providerKey: input.providerKey,
        providerLabel: input.providerLabel,
        environment: input.environment,
        workflow: input.workflow,
        recipientMasked: input.recipientMasked,
        status: input.status,
        transport: input.transport,
        retryCount: input.retryCount,
        providerMessageRef: input.providerMessageRef,
        failureReason: input.failureReason,
      },
    });
  }

  async listDeliveryLogs(
    query: EmailDeliveryLogQuery,
  ): Promise<{ readonly total: number; readonly rows: readonly EmailDeliveryLogRecord[] }> {
    const where: Prisma.EmailDeliveryLogWhereInput = {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.workflow !== undefined ? { workflow: query.workflow } : {}),
      ...(query.environment !== undefined ? { environment: query.environment } : {}),
      ...(query.search !== undefined && query.search.length > 0
        ? {
            OR: [
              { recipientMasked: { contains: query.search, mode: 'insensitive' as const } },
              { providerLabel: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.emailDeliveryLog.count({ where }),
      this.prisma.emailDeliveryLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.take,
        skip: query.skip,
      }),
    ]);

    return {
      total,
      rows: rows.map((row) => ({
        id: row.id,
        providerConfigurationId: row.providerConfigurationId,
        providerKey: row.providerKey,
        providerLabel: row.providerLabel,
        environment: row.environment as EmailProviderEnvironment,
        workflow: row.workflow,
        recipientMasked: row.recipientMasked,
        status: row.status as EmailDeliveryLogRecord['status'],
        transport: row.transport,
        retryCount: row.retryCount,
        providerMessageRef: row.providerMessageRef,
        failureReason: row.failureReason,
        createdAt: row.createdAt,
      })),
    };
  }

  async countTestEmailsSince(providerConfigurationId: string, since: Date): Promise<number> {
    return this.prisma.emailDeliveryLog.count({
      where: {
        providerConfigurationId,
        workflow: 'test-email',
        createdAt: { gte: since },
      },
    });
  }

  async listTemplateSettings(): Promise<Readonly<Record<string, boolean>>> {
    const rows = await this.prisma.emailTemplateSetting.findMany({
      select: { template: true, enabled: true },
    });
    return Object.fromEntries(rows.map((row) => [row.template, row.enabled]));
  }

  async setTemplateEnabled(
    template: string,
    enabled: boolean,
    actorUserId: string,
    audit: EmailProviderAudit,
  ): Promise<void> {
    const auditData = this.auditData(actorUserId, audit);
    await this.prisma.$transaction(async (tx) => {
      await tx.emailTemplateSetting.upsert({
        where: { template },
        create: { template, enabled, version: 1, updatedByUserId: actorUserId },
        update: { enabled, version: { increment: 1 }, updatedByUserId: actorUserId },
      });
      await tx.identityAuditEvent.create({ data: auditData });
    });
  }

  async getRegistrationSetting(): Promise<PlatformRegistrationSettingRecord | undefined> {
    const row = await this.prisma.platformRegistrationSetting.findUnique({
      where: { id: REGISTRATION_SETTING_ID },
    });
    return row ? toRegistrationRecord(row) : undefined;
  }

  async setRegistrationSetting(input: SetRegistrationSettingInput): Promise<SetRegistrationSettingResult> {
    const audit = this.auditData(input.actorUserId, input.audit);
    return this.prisma.$transaction<SetRegistrationSettingResult>(async (tx) => {
      const existing = await tx.platformRegistrationSetting.findUnique({
        where: { id: REGISTRATION_SETTING_ID },
        select: { version: true },
      });
      const currentVersion = existing?.version ?? 0;
      if (currentVersion !== input.expectedVersion) return { kind: 'version_conflict' };

      const saved = existing
        ? await tx.platformRegistrationSetting.update({
            where: { id: REGISTRATION_SETTING_ID },
            data: {
              enabled: input.enabled,
              version: { increment: 1 },
              updatedByUserId: input.actorUserId,
              updatedAt: input.now,
            },
          })
        : await tx.platformRegistrationSetting.create({
            data: {
              id: REGISTRATION_SETTING_ID,
              enabled: input.enabled,
              version: 1,
              updatedByUserId: input.actorUserId,
              updatedAt: input.now,
            },
          });
      await tx.identityAuditEvent.create({ data: audit });
      return { kind: 'saved', record: toRegistrationRecord(saved) };
    });
  }

  private auditData(
    actorUserId: string,
    audit: EmailProviderAudit,
  ): {
    actorUserId: string;
    action: string;
    outcome: 'SUCCESS';
    metadata: Prisma.InputJsonValue;
  } {
    if (audit.actorUserId !== actorUserId) {
      throw new Error('Email-provider audit actor does not match the mutation actor.');
    }
    assertKnownAuditAction(audit.action);
    if (!isSafeAuditMetadata(audit.metadata)) {
      throw new Error('Refusing to write unsafe email-provider audit metadata.');
    }
    return {
      actorUserId,
      action: audit.action,
      outcome: 'SUCCESS',
      metadata: audit.metadata as unknown as Prisma.InputJsonValue,
    };
  }
}

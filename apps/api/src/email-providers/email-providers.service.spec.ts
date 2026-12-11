import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { FakeAuditStore } from '../../test/fakes/auth.fakes.js';
import type { ApiConfig } from '../config/api.config.js';
import { AesEmailCredentialCipher } from '../email-delivery/email-credential-cipher.js';
import type { EmailProviderResolverService } from '../email-delivery/email-provider-resolver.service.js';
import type {
  CreateEmailProviderInput,
  EmailDeliveryLogInput,
  EmailDeliveryLogQuery,
  EmailProviderConfigurationRecord,
  EmailProviderStore,
  SaveEmailCredentialsInput,
  SetEmailProviderActiveInput,
  UpdateEmailProviderInput,
} from '../email-delivery/email-providers.store.js';
import { EmailProvidersService } from './email-providers.service.js';

const KEY = Buffer.alloc(32, 11).toString('base64');
const SECRET = 'do-not-leak-this-password';
const NOW = new Date('2026-12-11T09:00:00.000Z');

/**
 * In-memory store implementing the same activation/version rules the Prisma
 * store enforces, so service behaviour (HTTP codes, masked views) is what's
 * under test rather than SQL.
 */
class FakeEmailProviderStore implements EmailProviderStore {
  rows = new Map<string, EmailProviderConfigurationRecord>();
  logs: EmailDeliveryLogInput[] = [];
  templates: Record<string, boolean> = {};
  testEmailCount = 0;
  #seq = 0;

  #record(input: CreateEmailProviderInput & { id?: string }, patch?: Partial<EmailProviderConfigurationRecord>): EmailProviderConfigurationRecord {
    const id = input.id ?? `cfg-${++this.#seq}`;
    const record: EmailProviderConfigurationRecord = {
      id,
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
      credentialsCiphertext: null,
      credentialFields: [],
      enabled: true,
      isActive: false,
      connectionStatus: 'UNVERIFIED',
      lastConnectionTestAt: null,
      lastConnectionError: null,
      lastTestEmailAt: null,
      lastTestEmailStatus: null,
      configuredAt: null,
      activatedAt: null,
      deactivatedAt: null,
      version: 1,
      createdByUserId: input.actorUserId,
      updatedByUserId: input.actorUserId,
      updatedByEmail: 'owner@truevine.example',
      createdAt: NOW,
      updatedAt: NOW,
      ...patch,
    };
    this.rows.set(id, record);
    return record;
  }

  async listProviders() {
    return [...this.rows.values()];
  }
  async findProvider(id: string) {
    return this.rows.get(id);
  }
  async findActive(environment: EmailProviderConfigurationRecord['environment']) {
    return [...this.rows.values()].find((row) => row.environment === environment && row.isActive);
  }
  async createProvider(input: CreateEmailProviderInput) {
    const clash = [...this.rows.values()].some(
      (row) => row.environment === input.environment && row.displayName === input.displayName,
    );
    if (clash) return { kind: 'name_conflict' } as const;
    return { kind: 'saved', record: this.#record(input) } as const;
  }
  async updateProvider(input: UpdateEmailProviderInput) {
    const existing = this.rows.get(input.id);
    if (!existing) return { kind: 'not_found' } as const;
    if (input.expectedVersion !== existing.version) return { kind: 'version_conflict' } as const;
    const clash = [...this.rows.values()].some(
      (row) => row.id !== input.id && row.environment === existing.environment && row.displayName === input.displayName,
    );
    if (clash) return { kind: 'name_conflict' } as const;
    const record = { ...existing, ...input, version: existing.version + 1, updatedAt: new Date() };
    this.rows.set(input.id, record);
    return { kind: 'saved', record } as const;
  }
  async saveCredentials(input: SaveEmailCredentialsInput) {
    const existing = this.rows.get(input.id);
    if (!existing) return { kind: 'not_found' } as const;
    if (existing.isActive) return { kind: 'active_conflict' } as const;
    if (input.expectedVersion !== existing.version) return { kind: 'version_conflict' } as const;
    const record: EmailProviderConfigurationRecord = {
      ...existing,
      credentialsCiphertext: input.credentialsCiphertext,
      credentialFields: input.credentialFields,
      configuredAt: input.credentialsCiphertext ? input.now : null,
      connectionStatus: 'UNVERIFIED',
      lastConnectionError: null,
      version: existing.version + 1,
      updatedAt: new Date(),
    };
    this.rows.set(input.id, record);
    return { kind: 'saved', record } as const;
  }
  async setActive(input: SetEmailProviderActiveInput) {
    const existing = this.rows.get(input.id);
    if (!existing) return { kind: 'not_found' } as const;
    if (!input.active) {
      const record = { ...existing, isActive: false, deactivatedAt: input.now, version: existing.version + 1 };
      this.rows.set(input.id, record);
      return { kind: 'updated', record } as const;
    }
    if (!existing.credentialsCiphertext) return { kind: 'missing_credentials' } as const;
    if (!existing.enabled) return { kind: 'disabled' } as const;
    if (existing.connectionStatus !== 'VERIFIED') return { kind: 'not_verified' } as const;
    for (const row of this.rows.values()) {
      if (row.environment === existing.environment && row.isActive && row.id !== input.id) {
        this.rows.set(row.id, { ...row, isActive: false, deactivatedAt: input.now, version: row.version + 1 });
      }
    }
    const record = { ...existing, isActive: true, activatedAt: input.now, version: existing.version + 1 };
    this.rows.set(input.id, record);
    return { kind: 'updated', record } as const;
  }
  async setEnabled(input: { id: string; enabled: boolean }) {
    const existing = this.rows.get(input.id);
    if (!existing) return { kind: 'not_found' } as const;
    if (existing.isActive && !input.enabled) return { kind: 'active_conflict' } as const;
    const record = { ...existing, enabled: input.enabled, version: existing.version + 1 };
    this.rows.set(input.id, record);
    return { kind: 'saved', record } as const;
  }
  async recordConnectionTest(input: { id: string; status: string; errorCode: string | null; at: Date }) {
    const existing = this.rows.get(input.id);
    if (!existing) return false;
    this.rows.set(input.id, {
      ...existing,
      connectionStatus: input.status,
      lastConnectionTestAt: input.at,
      lastConnectionError: input.status === 'VERIFIED' ? null : input.errorCode,
      version: existing.version + 1,
    });
    return true;
  }
  async recordTestEmail(input: { id: string; status: string; at: Date }) {
    const existing = this.rows.get(input.id);
    if (!existing) return false;
    this.testEmailCount += 1;
    this.rows.set(input.id, {
      ...existing,
      lastTestEmailStatus: input.status,
      lastTestEmailAt: input.at,
      version: existing.version + 1,
    });
    return true;
  }
  async insertDeliveryLog(input: EmailDeliveryLogInput) {
    this.logs.push(input);
  }
  async listDeliveryLogs(query: EmailDeliveryLogQuery) {
    let rows = this.logs.map((log, index) => ({ ...log, id: `log-${index}`, createdAt: NOW }));
    if (query.status) rows = rows.filter((row) => row.status === query.status);
    if (query.workflow) rows = rows.filter((row) => row.workflow === query.workflow);
    if (query.environment) rows = rows.filter((row) => row.environment === query.environment);
    return { total: rows.length, rows: rows.slice(query.skip, query.skip + query.take) };
  }
  async countTestEmailsSince() {
    return this.testEmailCount;
  }
  async listTemplateSettings() {
    return { ...this.templates };
  }
  async setTemplateEnabled(template: string, enabled: boolean) {
    this.templates[template] = enabled;
  }
  registrationSetting: { enabled: boolean; version: number; updatedByUserId: string | null; updatedAt: Date } | undefined;
  async getRegistrationSetting() {
    return this.registrationSetting
      ? { id: 'public_registration', ...this.registrationSetting }
      : undefined;
  }
  async setRegistrationSetting(input: {
    enabled: boolean;
    expectedVersion: number;
    actorUserId: string;
    now: Date;
  }) {
    const currentVersion = this.registrationSetting?.version ?? 0;
    if (currentVersion !== input.expectedVersion) return { kind: 'version_conflict' } as const;
    this.registrationSetting = {
      enabled: input.enabled,
      version: currentVersion + 1,
      updatedByUserId: input.actorUserId,
      updatedAt: input.now,
    };
    return {
      kind: 'saved',
      record: { id: 'public_registration', ...this.registrationSetting },
    } as const;
  }
}

function resolverStub(): EmailProviderResolverService {
  return {
    runtimeEnvironment: () => 'TEST',
    testConnection: async () => ({ ok: true }),
    decryptCredentials: () => ({ password: SECRET }),
    buildSender: () => ({
      send: async () => ({ delivered: true, transport: 'smtp', providerMessageRef: 'ref-1' }),
    }),
  } as unknown as EmailProviderResolverService;
}

function setup(
  key: string | null = KEY,
  options: { envGate?: boolean; legal?: boolean } = {},
) {
  const store = new FakeEmailProviderStore();
  const audit = new FakeAuditStore();
  const config = {
    environment: 'development',
    publicRegistrationEnabled: options.envGate ?? false,
    legalDocumentsApproved: options.legal ?? false,
  } as unknown as ApiConfig;
  const database = {
    identityAuditEvent: { findMany: async () => [] },
  } as never;
  const service = new EmailProvidersService(
    store,
    new AesEmailCredentialCipher(key),
    resolverStub(),
    audit,
    config,
    database,
  );
  return { store, audit, service };
}

const smtpBody = {
  environment: 'TEST',
  providerKey: 'CUSTOM_SMTP',
  displayName: 'Primary SMTP',
  smtpHost: 'smtp.example.com',
  smtpPort: 587,
  smtpSecurity: 'STARTTLS',
  smtpUsername: 'mailer@example.com',
  senderName: 'Truevine Voice',
  senderEmail: 'no-reply@example.com',
  timeoutMs: 10000,
};

async function expectHttpError(run: () => Promise<unknown>, status: number, code: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    const exception = error as HttpException;
    expect(exception.getStatus()).toBe(status);
    expect((exception.getResponse() as { error?: { code?: string } }).error?.code).toBe(code);
    return;
  }
  throw new Error(`Expected ${status} ${code} but the call succeeded.`);
}

describe('EmailProvidersService', () => {
  it('creates an unconfigured SMTP provider and never returns credential values', async () => {
    const { service, store } = setup();
    const view = await service.create('owner-1', { ...smtpBody, credentials: { password: SECRET } });

    expect(view.status).toBe('CONFIGURATION_SAVED');
    expect(view.configured).toBe(true);
    expect(view.credentialFields).toEqual([
      expect.objectContaining({ name: 'password', present: true }),
    ]);
    expect(JSON.stringify(view)).not.toContain(SECRET);
    const stored = [...store.rows.values()][0]!;
    expect(stored.credentialsCiphertext).not.toContain(SECRET);
    expect(stored.credentialsCiphertext).not.toBeNull();
  });

  it('starts NOT_CONFIGURED without credentials and blocks activation', async () => {
    const { service } = setup();
    const view = await service.create('owner-1', smtpBody);

    expect(view.status).toBe('NOT_CONFIGURED');
    expect(view.activationBlockedReason).toBe('credentials_required');
    await expectHttpError(
      () => service.setActive('owner-1', view.id, { active: true }),
      409,
      'credentials_required',
    );
  });

  it('refuses credential writes fail-closed when no encryption key is configured', async () => {
    const { service, store } = setup(null);
    const view = await service.create('owner-1', smtpBody);
    expect(view.status).toBe('NOT_CONFIGURED');

    await expectHttpError(
      () =>
        service.rotateCredentials('owner-1', view.id, {
          credentials: { password: SECRET },
          expectedVersion: view.version,
        }),
      503,
      'credential_encryption_unavailable',
    );
    expect([...store.rows.values()][0]?.credentialsCiphertext).toBeNull();
  });

  it('rejects coming-soon providers, bad hosts, unknown fields and bad endpoints', async () => {
    const { service } = setup();

    await expectHttpError(
      () => service.create('owner-1', { ...smtpBody, providerKey: 'MICROSOFT365_GRAPH' }),
      400,
      'invalid_provider',
    );
    await expectHttpError(
      () => service.create('owner-1', { ...smtpBody, smtpHost: 'https://smtp.example.com:587' }),
      400,
      'invalid_smtp_host',
    );
    await expectHttpError(
      () => service.create('owner-1', { ...smtpBody, surprise: true }),
      400,
      'invalid_request',
    );
    await expectHttpError(
      () =>
        service.create('owner-1', {
          environment: 'PRODUCTION',
          providerKey: 'CUSTOM_HTTP',
          displayName: 'Hook',
          endpoint: 'https://hooks.example.com/send?token=x',
          senderName: 'Truevine Voice',
          senderEmail: 'no-reply@example.com',
          credentials: { authorizationHeader: 'Bearer x' },
        }),
      400,
      'invalid_endpoint',
    );
    await expectHttpError(
      () =>
        service.create('owner-1', {
          ...smtpBody,
          displayName: 'Other SMTP',
          credentials: { password: SECRET, apiKey: 're_x' },
        }),
      400,
      'invalid_credentials',
    );
  });

  it('verifies the connection separately, then allows activation', async () => {
    const { service } = setup();
    const created = await service.create('owner-1', { ...smtpBody, credentials: { password: SECRET } });

    await expectHttpError(
      () => service.setActive('owner-1', created.id, { active: true }),
      409,
      'connection_verification_required',
    );

    const tested = await service.testConnection('owner-1', created.id);
    expect(tested).toMatchObject({ ok: true, code: 'OK', connectionStatus: 'VERIFIED' });
    expect(tested.provider.status).toBe('CONNECTION_VERIFIED');

    const active = await service.setActive('owner-1', created.id, { active: true });
    expect(active.status).toBe('ACTIVE');
    expect(active.isActive).toBe(true);
  });

  it('requires explicit confirmation for a test email and rate-limits repeats', async () => {
    const { service, store } = setup();
    const created = await service.create('owner-1', { ...smtpBody, credentials: { password: SECRET } });

    await expectHttpError(
      () => service.sendTestEmail('owner-1', created.id, { recipient: 'ops@example.com' }),
      400,
      'confirmation_required',
    );

    const sent = await service.sendTestEmail('owner-1', created.id, {
      recipient: 'ops@example.com',
      confirm: true,
    });
    expect(sent).toMatchObject({ ok: true, status: 'ACCEPTED', providerMessageRef: 'ref-1' });
    expect(sent.provider.lastTestEmailStatus).toBe('ACCEPTED');
    expect(store.logs.at(-1)).toMatchObject({ status: 'ACCEPTED', recipientMasked: 'o***@example.com' });
    expect(JSON.stringify(store.logs.at(-1))).not.toContain('ops@example.com');

    store.testEmailCount = 5;
    await expectHttpError(
      () =>
        service.sendTestEmail('owner-1', created.id, { recipient: 'ops@example.com', confirm: true }),
      429,
      'test_email_rate_limited',
    );
  });

  it('keeps mandatory templates enabled and previews only synthetic links', async () => {
    const { service } = setup();
    const { templates } = (await service.templates('owner-1')) as {
      templates: Array<{ key: string; textBody: string; mandatory: boolean }>;
    };
    const verification = templates.find((entry) => entry.key === 'email-verification')!;
    expect(verification.textBody).toContain('example.invalid');
    expect(JSON.stringify(templates)).not.toContain('truevinecloud.online');

    await expectHttpError(
      () => service.setTemplateEnabled('owner-1', 'email-verification', { enabled: false }),
      409,
      'template_mandatory',
    );
  });

  it('reports readiness without claiming registration is on', async () => {
    const { service } = setup();
    const readiness = await service.readiness('owner-1');

    expect(readiness).toMatchObject({
      activeSource: 'NONE',
      emailReady: false,
      prerequisitesMet: false,
      registrationReady: false,
    });
    expect((readiness.checks as Record<string, boolean>)['publicRegistrationEnabled']).toBe(false);
    expect((readiness.checks as Record<string, boolean>)['legalDocumentsApproved']).toBe(false);
  });

  it('detects optimistic-concurrency conflicts on update', async () => {
    const { service } = setup();
    const created = await service.create('owner-1', smtpBody);

    await expectHttpError(
      () =>
        service.update('owner-1', created.id, {
          displayName: 'Primary SMTP',
          smtpHost: 'smtp.example.com',
          smtpPort: 587,
          smtpSecurity: 'STARTTLS',
          senderName: 'Truevine Voice',
          senderEmail: 'no-reply@example.com',
          expectedVersion: created.version + 5,
        }),
      409,
      'version_conflict',
    );
  });

  it('reports registration settings closed by default with every blocker listed', async () => {
    const { service } = setup();
    const settings = await service.registrationSettings('owner-1');

    expect(settings).toMatchObject({
      deploymentGateEnabled: false,
      legalDocumentsApproved: false,
      runtimeEnabled: false,
      effectiveEnabled: false,
      version: 0,
      updatedAt: null,
      canEnable: false,
    });
    expect(settings.blockers).toEqual([
      'deployment_gate_disabled',
      'legal_documents_not_approved',
      'email_not_ready',
    ]);
  });

  it('refuses to enable registration without confirmation, deployment gate, legal approval, or ready email', async () => {
    const gated = setup();
    await expectHttpError(
      () =>
        gated.service.setRegistrationEnabled('owner-1', { enabled: true, expectedVersion: 0 }),
      400,
      'confirmation_required',
    );
    await expectHttpError(
      () =>
        gated.service.setRegistrationEnabled('owner-1', {
          enabled: true,
          confirm: true,
          expectedVersion: 0,
        }),
      409,
      'deployment_gate_disabled',
    );

    const noLegal = setup(KEY, { envGate: true, legal: false });
    await expectHttpError(
      () =>
        noLegal.service.setRegistrationEnabled('owner-1', {
          enabled: true,
          confirm: true,
          expectedVersion: 0,
        }),
      409,
      'legal_documents_not_approved',
    );

    const noEmail = setup(KEY, { envGate: true, legal: true });
    await expectHttpError(
      () =>
        noEmail.service.setRegistrationEnabled('owner-1', {
          enabled: true,
          confirm: true,
          expectedVersion: 0,
        }),
      409,
      'email_not_ready',
    );
  });

  it('enables registration only with all prerequisites met, and can always disable', async () => {
    const { service } = setup(KEY, { envGate: true, legal: true });
    const created = await service.create('owner-1', {
      ...smtpBody,
      credentials: { password: SECRET },
    });
    await service.testConnection('owner-1', created.id);
    await service.sendTestEmail('owner-1', created.id, {
      recipient: 'ops@example.com',
      confirm: true,
    });
    await service.setActive('owner-1', created.id, { active: true });

    const beforeEnable = await service.registrationSettings('owner-1');
    expect(beforeEnable).toMatchObject({ canEnable: true, blockers: [], effectiveEnabled: false });

    await expectHttpError(
      () =>
        service.setRegistrationEnabled('owner-1', {
          enabled: true,
          confirm: true,
          expectedVersion: 9,
        }),
      409,
      'version_conflict',
    );

    const enabled = await service.setRegistrationEnabled('owner-1', {
      enabled: true,
      confirm: true,
      expectedVersion: 0,
    });
    expect(enabled).toMatchObject({
      runtimeEnabled: true,
      effectiveEnabled: true,
      version: 1,
    });

    const disabled = await service.setRegistrationEnabled('owner-1', {
      enabled: false,
      confirm: true,
      expectedVersion: 1,
    });
    expect(disabled).toMatchObject({
      runtimeEnabled: false,
      effectiveEnabled: false,
      version: 2,
    });
  });
});

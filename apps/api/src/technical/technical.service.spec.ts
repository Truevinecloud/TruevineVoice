/**
 * Unit tests for the technical service (RBAC-010).
 *
 * Backed by in-memory fakes, not PostgreSQL, as AGENTS.md 13 requires. The
 * fake store records every input it was handed, so "did the audit trail filter
 * reach the store?" is an assertion rather than a comment. The E2E suite
 * repeats the same behaviour against real PostgreSQL.
 */

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { HealthReport } from '@truevine/shared';

import { FakeAuditStore } from '../../test/fakes/auth.fakes.js';
import { HealthService } from '../health/health.service.js';
import {
  VoiceProvidersService,
  type VoiceProviderDiagnostic,
} from '../voice-providers/voice-providers.service.js';

import type {
  TechnicalAuditEventRecord,
  TechnicalAuditTrailInput,
  TechnicalStore,
} from './technical.store.js';
import { TechnicalService } from './technical.service.js';

const ACTOR = '00000000-0000-4000-8000-000000000003';
const NOW = new Date('2026-10-20T00:00:00Z');

class FakeTechnicalStore implements TechnicalStore {
  lastAudit?: TechnicalAuditTrailInput;
  events: TechnicalAuditEventRecord[] = [];

  async platformAuditEvents(
    input: TechnicalAuditTrailInput,
  ): Promise<readonly TechnicalAuditEventRecord[]> {
    this.lastAudit = input;
    return this.events;
  }
}

/** Stored-fact provider diagnostics; no provider call is possible through it. */
class FakeVoiceProvidersService {
  diagnostics = vi.fn(async (): Promise<readonly VoiceProviderDiagnostic[] | null> => [
    {
      environment: 'SANDBOX',
      configured: false,
      enabled: false,
      ready: false,
      reasons: [{ code: 'NOT_CONFIGURED', message: 'Save the provider configuration first.' }],
    },
    {
      environment: 'PRODUCTION',
      configured: false,
      enabled: false,
      ready: false,
      reasons: [{ code: 'NOT_CONFIGURED', message: 'Save the provider configuration first.' }],
    },
  ]);
  readiness = vi.fn(async (environment: string) => ({
    ready: false,
    configured: false,
    keyDecryptable: false,
    verified: false,
    verificationTimePresent: false,
    voiceNumberValid: false,
    enabled: false,
    productionAuthorized: environment !== 'PRODUCTION',
    emergencyStop: false,
    reasons: [{ code: 'NOT_CONFIGURED' as const, message: 'Save the provider configuration first.' }],
  }));
  history = vi.fn(async () => []);
  list = vi.fn(async () => []);
  save = vi.fn(async () => undefined);
  testConnection = vi.fn(async () => undefined);
  activate = vi.fn(async () => undefined);
  rotate = vi.fn(async () => undefined);
  reencrypt = vi.fn(async () => undefined);
}

/** A health service whose probe outcome the test controls. */
function aHealthService(status: 'ok' | 'degraded' = 'ok'): HealthService {
  const report: HealthReport = {
    status,
    service: 'truevine-voice-api',
    version: '0.1.0-test',
    environment: 'test',
    uptimeSeconds: 42,
    timestamp: NOW.toISOString(),
    dependencies: {
      postgres: { status: 'up', latencyMs: 1 },
      redis: { status: 'up', latencyMs: 2 },
    },
  };

  return { check: async () => report } as unknown as HealthService;
}

function anAuditEvent(
  overrides: Partial<TechnicalAuditEventRecord> = {},
): TechnicalAuditEventRecord {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    trail: 'identity',
    action: 'auth.sign_in.succeeded',
    outcome: 'SUCCESS',
    scope: null,
    targetType: null,
    targetId: null,
    occurredAt: NOW,
    actorUserId: ACTOR,
    actorEmail: 'operator@example.invalid',
    metadata: {},
    ...overrides,
  };
}

function fakeProviders(): VoiceProvidersService {
  return new FakeVoiceProvidersService() as unknown as VoiceProvidersService;
}

function buildService(): {
  service: TechnicalService;
  store: FakeTechnicalStore;
  audit: FakeAuditStore;
  providers: FakeVoiceProvidersService;
} {
  const store = new FakeTechnicalStore();
  const audit = new FakeAuditStore();
  const providers = new FakeVoiceProvidersService();
  return {
    service: new TechnicalService(
      aHealthService(), store, audit, providers as unknown as VoiceProvidersService,
    ),
    store,
    audit,
    providers,
  };
}

async function expectError(
  promise: Promise<unknown>,
  type: abstract new (...args: never[]) => Error,
  code?: string,
): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );

  expect(error).toBeInstanceOf(type);
  if (code !== undefined) {
    expect((error as { getResponse(): unknown }).getResponse()).toMatchObject({ error: { code } });
  }
}

describe('TechnicalService overview', () => {
  it('composes the health report with honestly-unavailable subsystems', async () => {
    const { service, audit } = buildService();

    const result = await service.overview(ACTOR);

    expect(result.application.status).toBe('ok');
    expect(result.application.dependencies.postgres?.status).toBe('up');
    expect(result.subsystems.voiceProvider).toMatchObject({
      status: 'not_ready',
      configured: false,
      enabled: false,
      ready: false,
      reasons: [
        expect.objectContaining({ code: 'NOT_CONFIGURED' }),
        expect.objectContaining({ code: 'NOT_CONFIGURED' }),
      ],
    });
    expect(result.subsystems.queues.status).toBe('not_integrated');
    expect(result.subsystems.logStorage.status).toBe('not_configured');
    expect(result.notAvailable).toContain('log_storage');
    expect(audit.identityEvents.map((event) => event.action)).toEqual([
      'platform.technical.overview_viewed',
    ]);
  });

  it('states that provider status is stored-fact only, not live availability', async () => {
    const { service } = buildService();

    const result = await service.overview(ACTOR);

    expect(result.subsystems.voiceProvider.detail).toMatch(/no live provider call/i);
    expect(result.subsystems.voiceProvider.environments).toHaveLength(2);
    expect(result.notAvailable).toContain('log_storage');
  });

  it('reports a ready environment from diagnostics without calling a provider', async () => {
    const { service, providers } = buildService();
    providers.diagnostics.mockResolvedValueOnce([{
      environment: 'SANDBOX',
      configured: true,
      enabled: true,
      ready: true,
      reasons: [],
    }]);

    const result = await service.overview(ACTOR);

    expect(result.subsystems.voiceProvider).toMatchObject({ status: 'ready', ready: true });
    expect(result.subsystems.voiceProvider.detail).toMatch(/no live provider call/i);
  });

  it('reports unreadable provider facts as not ready with an explicit reason', async () => {
    const { service, providers } = buildService();
    providers.diagnostics.mockResolvedValueOnce(null);

    const result = await service.overview(ACTOR);

    expect(result.subsystems.voiceProvider.status).toBe('not_ready');
    expect(result.subsystems.voiceProvider.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PROVIDER_STATUS_UNAVAILABLE' }),
      ]),
    );
  });

  it('surfaces a degraded application without failing the request', async () => {
    const store = new FakeTechnicalStore();
    const audit = new FakeAuditStore();
    const service = new TechnicalService(aHealthService('degraded'), store, audit, fakeProviders());

    const result = await service.overview(ACTOR);

    expect(result.application.status).toBe('degraded');
    expect(audit.identityEvents.map((event) => event.action)).toEqual([
      'platform.technical.overview_viewed',
    ]);
  });
});

describe('TechnicalService providers and queues', () => {
  it('reports Africa’s Talking readiness from stored facts', async () => {
    const { service, audit } = buildService();

    const result = await service.providers(ACTOR);

    expect(result.providers).toEqual([
      expect.objectContaining({
        name: 'africas_talking_voice',
        status: 'not_ready',
        environments: expect.arrayContaining([
          expect.objectContaining({ environment: 'SANDBOX', ready: false }),
        ]),
      }),
    ]);
    expect(result.providers[0]?.detail).toMatch(/no live provider call/i);
    expect(audit.identityEvents.map((event) => event.action)).toEqual([
      'platform.technical.providers_viewed',
    ]);
  });

  it('reports no queues rather than inventing queued work', async () => {
    const { service, audit } = buildService();

    const result = await service.queues(ACTOR);

    expect(result.status).toBe('not_integrated');
    expect(result.queues).toEqual([]);
    expect(result.failedJobs).toEqual([]);
    expect(audit.identityEvents.map((event) => event.action)).toEqual([
      'platform.technical.queues_viewed',
    ]);
  });

  it('reports no log store rather than an empty one', async () => {
    const { service, audit } = buildService();

    const result = await service.logs(ACTOR);

    expect(result.status).toBe('not_configured');
    expect(result.entries).toEqual([]);
    expect(audit.identityEvents.map((event) => event.action)).toEqual([
      'platform.technical.logs_viewed',
    ]);
  });
});

describe('TechnicalService audit trail', () => {
  it('projects Technical Admin events through an explicit privacy allowlist', async () => {
    const { service, store, audit } = buildService();
    store.events = [
      anAuditEvent({
        action: 'platform.technical.overview_viewed',
        metadata: { secret: 'must-not-leak', customerEmail: 'customer@example.invalid' },
      }),
    ];
    const result = await service.auditTrail(ACTOR, {}, 'TECHNICAL_ADMIN');
    expect(store.lastAudit).toEqual({
      action: undefined,
      after: undefined,
      limit: 51,
      platformOperationsOnly: true,
    });
    expect(result.events[0]).toEqual({
      id: store.events[0]!.id,
      trail: 'identity',
      action: 'platform.technical.overview_viewed',
      outcome: 'SUCCESS',
      scope: null,
      occurredAt: NOW.toISOString(),
    });
    expect(JSON.stringify(result)).not.toContain('example.invalid');
    expect(JSON.stringify(result)).not.toContain('must-not-leak');
    expect(audit.identityEvents[0]?.action).toBe('platform.technical.audit_viewed');
  });

  it('refuses non-platform action filters for Technical Admin', async () => {
    const { service, store } = buildService();
    await expect(
      service.auditTrail(ACTOR, { action: 'auth.sign_in.succeeded' }, 'TECHNICAL_ADMIN'),
    ).rejects.toMatchObject({ status: 403 });
    expect(store.lastAudit).toBeUndefined();
  });

  it.each(['PLATFORM_OWNER', 'SUPPORT_ADMIN', 'AUDITOR'] as const)(
    'preserves %s audit access and projection',
    async (role) => {
      const { service, store } = buildService();
      store.events = [anAuditEvent()];
      const result = await service.auditTrail(ACTOR, { action: 'auth.sign_in.succeeded' }, role);
      expect(store.lastAudit).not.toHaveProperty('platformOperationsOnly');
      expect(result.events[0]).toMatchObject({
        actor: { email: 'operator@example.invalid' },
        metadata: {},
      });
    },
  );
  it('pages at 50 and returns a trail-qualified cursor', async () => {
    const { service, store } = buildService();
    store.events = Array.from({ length: 51 }, (_, index) =>
      anAuditEvent({
        id: `${index + 1}`.padStart(36, '0'),
        trail: 'identity',
        occurredAt: new Date(NOW.getTime() + index),
      }),
    );

    const result = await service.auditTrail(ACTOR, {});

    expect(store.lastAudit).toEqual({ action: undefined, after: undefined, limit: 51 });
    expect(result.events).toHaveLength(50);
    expect(result.nextCursor).toBe(`identity:${'50'.padStart(36, '0')}`);
  });

  it('returns a null cursor when nothing more exists', async () => {
    const { service, store } = buildService();
    store.events = [anAuditEvent()];

    const result = await service.auditTrail(ACTOR, {});

    expect(result.nextCursor).toBeNull();
  });

  it('decodes a trail-qualified cursor back into a position', async () => {
    const { service, store } = buildService();
    const id = '10000000-0000-4000-8000-0000000000aa';

    await service.auditTrail(ACTOR, { cursor: `security:${id}` });

    expect(store.lastAudit?.after).toEqual({ trail: 'security', eventId: id });
  });

  it('passes a known action filter through and records only the fact of the read', async () => {
    const { service, store, audit } = buildService();

    await service.auditTrail(ACTOR, { action: 'platform.support.organization_viewed' });

    expect(store.lastAudit?.action).toBe('platform.support.organization_viewed');
    expect(audit.identityEvents[0]).toMatchObject({
      action: 'platform.technical.audit_viewed',
      metadata: { action: 'platform.support.organization_viewed' },
    });
  });

  it('does not record the filter key when no action was supplied', async () => {
    const { service, audit } = buildService();

    await service.auditTrail(ACTOR, {});

    expect(audit.identityEvents[0]?.metadata).toEqual({});
  });

  it('rejects an unknown action filter', async () => {
    const { service } = buildService();

    await expectError(
      service.auditTrail(ACTOR, { action: 'made.up.action' }),
      BadRequestException,
      'invalid_action',
    );
  });

  it('rejects a cursor without a valid trail prefix', async () => {
    const { service } = buildService();

    await expectError(
      service.auditTrail(ACTOR, { cursor: '10000000-0000-4000-8000-000000000001' }),
      BadRequestException,
      'invalid_cursor',
    );
    await expectError(
      service.auditTrail(ACTOR, { cursor: 'organization:10000000-0000-4000-8000-000000000001' }),
      BadRequestException,
      'invalid_cursor',
    );
    await expectError(
      service.auditTrail(ACTOR, { cursor: 'identity:not-a-uuid' }),
      BadRequestException,
      'invalid_cursor',
    );
  });

  it('propagates a cursor-not-found from the store', async () => {
    const store = new FakeTechnicalStore();
    store.platformAuditEvents = async () => {
      throw new NotFoundException({
        error: { code: 'audit_cursor_not_found', message: 'gone' },
      });
    };
    const service = new TechnicalService(aHealthService(), store, new FakeAuditStore(), fakeProviders());

    await expectError(
      service.auditTrail(ACTOR, { cursor: 'identity:10000000-0000-4000-8000-000000000001' }),
      NotFoundException,
      'audit_cursor_not_found',
    );
  });
});

describe('TechnicalService audit is fail-closed', () => {
  it('propagates an audit-store failure instead of returning the data', async () => {
    const store = new FakeTechnicalStore();
    store.events = [anAuditEvent()];
    const audit = new FakeAuditStore();
    audit.recordIdentity = async () => {
      throw new Error('audit unavailable');
    };
    const service = new TechnicalService(aHealthService(), store, audit, fakeProviders());

    await expect(service.auditTrail(ACTOR, {})).rejects.toThrow('audit unavailable');
  });

  it('refuses to write credential-shaped metadata', async () => {
    const store = new FakeTechnicalStore();
    const audit = new FakeAuditStore();
    const service = new TechnicalService(aHealthService(), store, audit, fakeProviders());
    // The service only ever builds its own metadata, so this asserts the guard
    // is wired rather than reachable from a caller - by driving the private
    // path through a subclass that overrides the action metadata.
    await expect(
      (
        service as unknown as {
          recordIdentityEvent(
            actor: string,
            action: string,
            metadata: Record<string, unknown>,
          ): Promise<void>;
        }
      ).recordIdentityEvent(ACTOR, 'platform.technical.logs_viewed', { token: 'secret' }),
    ).rejects.toThrow(/credential-shaped/);
  });
});

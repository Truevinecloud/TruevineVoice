import { describe, expect, it, vi } from 'vitest';

import { OperationsService } from './operations.service.js';
import type { OperationsStore } from './operations.store.js';

const campaign = {
  organizationId: 'org-1',
  organizationName: 'Synthetic org',
  organizationSlug: 'synthetic-org',
  id: 'campaign-1',
  name: 'Synthetic campaign',
  status: 'PAUSED' as const,
  emergencyStoppedAt: new Date('2026-10-20T00:00:00Z'),
  updatedAt: new Date('2026-10-20T00:00:00Z'),
};

const ORG_ID = '11111111-2222-4333-8444-555555555555';
const suspendedOrganization = {
  id: ORG_ID,
  name: 'Synthetic org',
  slug: 'synthetic-org',
  status: 'SUSPENDED' as const,
  createdAt: new Date('2026-10-20T00:00:00Z'),
  campaignCount: 0,
  suspendedAt: new Date('2026-12-08T00:00:00Z'),
};

function service(storeOverrides: Partial<OperationsStore> = {}) {
  const store: OperationsStore = {
    listOrganizations: vi.fn(async () => []),
    listCampaigns: vi.fn(async () => []),
    emergencyStop: vi.fn(async () => ({ kind: 'stopped' as const, campaign })),
    setOrganizationSuspended: vi.fn(async () => ({
      kind: 'suspended' as const,
      organization: suspendedOrganization,
    })),
    setOrganizationLifecycle: vi.fn(async () => ({
      kind: 'changed' as const,
      organization: { ...suspendedOrganization, status: 'ARCHIVED' as const },
    })),
    ...storeOverrides,
  };
  const health = { check: vi.fn(async () => ({ status: 'ok', dependencies: {} })) };
  const observability = { state: { samples: {}, evaluations: [] } };
  const pilotMetrics = { report: vi.fn(async () => ({ status: 'test' })) };
  const voiceProviders = { diagnostics: vi.fn(async () => []) };
  return {
    operations: new OperationsService(store, health as never, observability as never, pilotMetrics as never, voiceProviders as never),
    store,
    health,
    observability,
    pilotMetrics,
    voiceProviders,
  };
}

describe('OperationsService', () => {
  it('uses the explicit lifecycle transition contract for archive operations', async () => {
    const state = service();
    const result = await state.operations.setOrganizationLifecycle!(
      ORG_ID,
      'operator-1',
      'ARCHIVED',
      'routine_administration',
      'Retention review completed',
    );
    expect(state.store.setOrganizationLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG_ID,
        actorUserId: 'operator-1',
        nextStatus: 'ARCHIVED',
        justification: 'Retention review completed',
      }),
    );
    expect(result).toMatchObject({ status: 'ARCHIVED', changeResult: 'changed' });
  });

  it('accepts only allowlisted reason codes and records actor and tenant scope', async () => {
    const state = service();
    await expect(
      state.operations.emergencyStop('org-1', 'campaign-1', 'operator-1', 'free text'),
    ).rejects.toMatchObject({ status: 400 });
    expect(state.store.emergencyStop).not.toHaveBeenCalled();

    const result = await state.operations.emergencyStop(
      'org-1',
      'campaign-1',
      'operator-1',
      'provider_incident',
    );
    expect(state.store.emergencyStop).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        campaignId: 'campaign-1',
        actorUserId: 'operator-1',
        reasonCode: 'provider_incident',
      }),
    );
    expect(result).toMatchObject({
      status: 'PAUSED',
      stopResult: 'stopped',
      voiceDispatchStopped: false,
    });
  });

  it('suspends an organization only with a structured reason and justification', async () => {
    const state = service();

    const result = await state.operations.setOrganizationSuspended(
      ORG_ID,
      'operator-1',
      true,
      'security_incident',
      '  Abuse investigation opened  ',
    );
    expect(state.store.setOrganizationSuspended).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG_ID,
        actorUserId: 'operator-1',
        suspended: true,
        reasonCode: 'security_incident',
        justification: 'Abuse investigation opened',
      }),
    );
    expect(result).toMatchObject({
      organizationId: ORG_ID,
      status: 'SUSPENDED',
      changeResult: 'suspended',
    });

    // Missing justification, unknown reason code and forged ids are refused
    // before the store is touched, so no state can change without evidence.
    (state.store.setOrganizationSuspended as ReturnType<typeof vi.fn>).mockClear();
    await expect(
      state.operations.setOrganizationSuspended(ORG_ID, 'operator-1', true, 'security_incident', undefined),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      state.operations.setOrganizationSuspended(ORG_ID, 'operator-1', true, 'free text reason', 'Because'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      state.operations.setOrganizationSuspended('not-a-uuid', 'operator-1', true, 'security_incident', 'Because'),
    ).rejects.toMatchObject({ status: 400 });
    expect(state.store.setOrganizationSuspended).not.toHaveBeenCalled();
  });

  it('passes idempotent suspension states through and maps unknown organizations to 404', async () => {
    const repeat = service({
      setOrganizationSuspended: vi.fn(async () => ({
        kind: 'already_suspended' as const,
        organization: suspendedOrganization,
      })),
    });
    await expect(
      repeat.operations.setOrganizationSuspended(ORG_ID, 'operator-1', true, 'correction', 'Reviewed'),
    ).resolves.toMatchObject({ status: 'SUSPENDED', changeResult: 'already_suspended' });

    const missing = service({
      setOrganizationSuspended: vi.fn(async () => ({ kind: 'not_found' as const })),
    });
    await expect(
      missing.operations.setOrganizationSuspended(ORG_ID, 'operator-1', false, 'correction', 'Reviewed'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('reports voice provider status from stored diagnostics without inventing call health', async () => {
    const state = service();
    const report = await state.operations.healthReport();
    expect(report.voiceProvider).toMatchObject({ status: 'not_configured', activeCalls: null });
    expect(report.voiceProvider.detail).toContain('No voice provider configuration');
  });

  it('reports configured-but-inactive voice provider distinctly', async () => {
    const state = service();
    (state.voiceProviders.diagnostics as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { environment: 'SANDBOX', configured: true, enabled: false, ready: false, reasons: [{ code: 'NOT_ENABLED', message: 'x' }] },
      { environment: 'PRODUCTION', configured: false, enabled: false, ready: false, reasons: [] },
    ]);
    const report = await state.operations.healthReport();
    expect(report.voiceProvider).toMatchObject({ status: 'configured_inactive', activeCalls: null });
  });
});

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

function service(storeOverrides: Partial<OperationsStore> = {}) {
  const store: OperationsStore = {
    listOrganizations: vi.fn(async () => []),
    listCampaigns: vi.fn(async () => []),
    emergencyStop: vi.fn(async () => ({ kind: 'stopped' as const, campaign })),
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

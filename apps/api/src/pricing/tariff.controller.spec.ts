import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { type Principal } from '../auth/principal.js';
import { TariffController } from './tariff.controller.js';

const ORG_ID = '11111111-1111-1111-1111-111111111111';
const TARIFFS = [
  {
    id: 'tariff-1',
    name: 'Standard',
    status: 'DRAFT',
    provider: 'generic',
    currency: 'UGX',
    ratePerSecondMinor: '10',
    customerChargeMinor: '0',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveUntil: null,
  },
  {
    id: 'tariff-2',
    name: 'Premium',
    status: 'APPROVED',
    provider: 'generic',
    currency: 'UGX',
    ratePerSecondMinor: '9007199254740993',
    customerChargeMinor: '9223372036854775807',
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveUntil: null,
  },
];

function makePrincipal(overrides: Partial<Principal> = {}): Principal {
  return {
    userId: 'user-1',
    email: 'user@example.com',
    sessionId: 'sess-1',
    platformRole: null,
    ...overrides,
  };
}

function makeController(overrides: {
  organizationStore?: {
    findMembership?: ReturnType<typeof vi.fn>;
    findOrganizationById?: ReturnType<typeof vi.fn>;
    readCustomOrganizationGrants?: ReturnType<typeof vi.fn>;
  };
  auditStore?: { record: ReturnType<typeof vi.fn> };
  tariff?: { listTariffs: ReturnType<typeof vi.fn> };
}): {
  controller: TariffController;
  organizationStore: {
    findMembership: ReturnType<typeof vi.fn>;
    findOrganizationById: ReturnType<typeof vi.fn>;
    readCustomOrganizationGrants: ReturnType<typeof vi.fn>;
  };
  auditStore: { record: ReturnType<typeof vi.fn> };
  tariff: { listTariffs: ReturnType<typeof vi.fn> };
} {
  const organizationStore = {
    findMembership: vi.fn().mockResolvedValue(undefined),
    findOrganizationById: vi.fn().mockResolvedValue({
      id: ORG_ID,
      name: 'Test Org',
      slug: 'test-org',
      suspendedAt: null,
    }),
    readCustomOrganizationGrants: vi.fn().mockResolvedValue([]),
    ...overrides.organizationStore,
  };
  const auditStore = { record: vi.fn(), ...overrides.auditStore };
  const tariff = { listTariffs: vi.fn().mockResolvedValue(TARIFFS), ...overrides.tariff };
  const controller = new TariffController(
    tariff as never,
    organizationStore as never,
    auditStore as never,
  );
  return { controller, organizationStore, auditStore, tariff };
}

describe('TariffController listTariffs authorization', () => {
  it('allows a platform owner to read any org tariffs without membership', async () => {
    const { controller, tariff, organizationStore } = makeController({
      organizationStore: { findMembership: vi.fn().mockResolvedValue(undefined) },
    });

    const result = await controller.listTariffs(
      makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
      ORG_ID,
    );

    expect(result).toEqual(TARIFFS);
    expect(tariff.listTariffs).toHaveBeenCalledWith(ORG_ID);
    expect(organizationStore.findMembership).not.toHaveBeenCalled();
  });

  it('allows a platform billing administrator to read any org tariffs without membership', async () => {
    const { controller, tariff, organizationStore } = makeController({
      organizationStore: { findMembership: vi.fn().mockResolvedValue(undefined) },
    });

    const result = await controller.listTariffs(
      makePrincipal({ platformRole: 'BILLING_ADMIN' }),
      ORG_ID,
    );

    expect(result).toEqual(TARIFFS);
    expect(tariff.listTariffs).toHaveBeenCalledWith(ORG_ID);
    expect(organizationStore.findMembership).not.toHaveBeenCalled();
  });

  it('allows an org member with billing read', async () => {
    const { controller, tariff } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'BILLING' }),
      },
    });

    const result = await controller.listTariffs(makePrincipal(), ORG_ID);

    expect(result).toEqual(TARIFFS);
    expect(tariff.listTariffs).toHaveBeenCalledWith(ORG_ID);
  });

  it('denies an org member without billing read (admin role)', async () => {
    const { controller, organizationStore, auditStore } = makeController({
      organizationStore: { findMembership: vi.fn().mockResolvedValue({ role: 'ADMIN' }) },
    });

    await expect(
      controller.listTariffs(makePrincipal(), ORG_ID),
    ).rejects.toThrow(ForbiddenException);

    expect(organizationStore.findMembership).toHaveBeenCalledWith(ORG_ID, 'user-1');
    expect(auditStore.record).toHaveBeenCalled();
  });

  it('denies a suspended organization', async () => {
    const { controller, auditStore } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'BILLING' }),
        findOrganizationById: vi.fn().mockResolvedValue({
          id: ORG_ID,
          name: 'Test Org',
          slug: 'test-org',
          suspendedAt: new Date(),
        }),
      },
    });

    await expect(
      controller.listTariffs(makePrincipal(), ORG_ID),
    ).rejects.toThrow(ForbiddenException);

    expect(auditStore.record).toHaveBeenCalled();
  });

  it('denies a platform role without platform billing read', async () => {
    const { controller, organizationStore, auditStore } = makeController({
      organizationStore: { findMembership: vi.fn().mockResolvedValue(undefined) },
    });

    await expect(
      controller.listTariffs(makePrincipal({ platformRole: 'TECHNICAL_ADMIN' }), ORG_ID),
    ).rejects.toThrow(ForbiddenException);

    // Falls through to the org-membership check (no membership → deny).
    expect(organizationStore.findMembership).toHaveBeenCalledWith(ORG_ID, 'user-1');
    expect(auditStore.record).toHaveBeenCalled();
  });

  it('denies a customer with no org membership', async () => {
    const { controller, organizationStore, auditStore } = makeController({
      organizationStore: { findMembership: vi.fn().mockResolvedValue(undefined) },
    });

    await expect(controller.listTariffs(makePrincipal(), ORG_ID)).rejects.toThrow(
      ForbiddenException,
    );

    expect(organizationStore.findMembership).toHaveBeenCalledWith(ORG_ID, 'user-1');
    expect(auditStore.record).toHaveBeenCalled();
  });

  it('loads custom organization grants for the effective-permission check', async () => {
    const { controller, organizationStore } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'BILLING' }),
        readCustomOrganizationGrants: vi.fn().mockResolvedValue([]),
      },
    });

    await controller.listTariffs(makePrincipal(), ORG_ID);

    expect(organizationStore.readCustomOrganizationGrants).toHaveBeenCalledWith(ORG_ID);
  });
});

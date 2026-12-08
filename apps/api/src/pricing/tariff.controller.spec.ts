import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { OrganizationGuard } from '../auth/organization.guard.js';
import { ORGANIZATION_PERMISSION } from '../auth/permission.decorators.js';
import { type Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { TariffController } from './tariff.controller.js';

const ORG_ID = '11111111-1111-1111-1111-111111111111';
const OTHER_ORG_ID = '22222222-2222-2222-2222-222222222222';
// Service rows keep exact bigint minor units; the second charge is the
// PostgreSQL INT64_MAX ceiling, so any Number() conversion would visibly
// lose precision (and any larger fixture would overflow the column type).
const TARIFFS = [
  {
    id: 'tariff-1',
    name: 'Standard',
    status: 'DRAFT',
    provider: 'africas-talking',
    currency: 'UGX',
    ratePerSecondMinor: 10n,
    customerChargeMinor: 1000n,
    effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    effectiveUntil: null,
  },
  {
    id: 'tariff-2',
    name: 'Premium',
    status: 'APPROVED',
    provider: 'africas-talking',
    currency: 'UGX',
    ratePerSecondMinor: 25n,
    customerChargeMinor: 9223372036854775807n,
    effectiveFrom: new Date('2026-02-01T00:00:00Z'),
    effectiveUntil: new Date('2027-02-01T00:00:00Z'),
  },
];
// Exact wire serialization: decimal strings for money, only permitted fields.
const SERIALIZED_TARIFFS = [
  { ...TARIFFS[0], ratePerSecondMinor: '10', customerChargeMinor: '1000' },
  { ...TARIFFS[1], ratePerSecondMinor: '25', customerChargeMinor: '9223372036854775807' },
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

    expect(result).toEqual(SERIALIZED_TARIFFS);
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

    expect(result).toEqual(SERIALIZED_TARIFFS);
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

    expect(result).toEqual(SERIALIZED_TARIFFS);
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
    const { controller, organizationStore, auditStore } = makeController({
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

    expect(organizationStore.findMembership).toHaveBeenCalledWith(ORG_ID, 'user-1');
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

  it('denies a custom billing:read grant because billing:read is not delegable', async () => {
    const { controller, tariff, auditStore } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'VIEWER' }),
        readCustomOrganizationGrants: vi.fn().mockResolvedValue(['billing:read']),
      },
    });

    await expect(controller.listTariffs(makePrincipal(), ORG_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(tariff.listTariffs).not.toHaveBeenCalled();
    expect(auditStore.record).toHaveBeenCalled();
  });

  it('denies a member whose custom grants were revoked (no role billing read)', async () => {
    const { controller, tariff } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'VIEWER' }),
        // Revoked: the trusted store no longer returns any grant.
        readCustomOrganizationGrants: vi.fn().mockResolvedValue([]),
      },
    });

    await expect(controller.listTariffs(makePrincipal(), ORG_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(tariff.listTariffs).not.toHaveBeenCalled();
  });

  it('denies when the membership belongs to a different organization (cross-tenant)', async () => {
    const findMembership = vi.fn(async (organizationId: string) =>
      organizationId === OTHER_ORG_ID ? { role: 'BILLING' } : undefined,
    );
    const { controller, tariff } = makeController({
      organizationStore: { findMembership },
    });

    await expect(controller.listTariffs(makePrincipal(), ORG_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(findMembership).toHaveBeenCalledWith(ORG_ID, 'user-1');
    expect(tariff.listTariffs).not.toHaveBeenCalled();
  });

  it('allows a non-billing platform role only through its org membership', async () => {
    const { controller, organizationStore } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'BILLING' }),
      },
    });

    const result = await controller.listTariffs(
      makePrincipal({ platformRole: 'TECHNICAL_ADMIN' }),
      ORG_ID,
    );

    expect(result).toEqual(SERIALIZED_TARIFFS);
    expect(organizationStore.findMembership).toHaveBeenCalledWith(ORG_ID, 'user-1');
  });

  it('fails closed when custom grants cannot be loaded', async () => {
    const { controller, tariff, auditStore } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'BILLING' }),
        readCustomOrganizationGrants: vi.fn().mockRejectedValue(new Error('store unavailable')),
      },
    });

    await expect(controller.listTariffs(makePrincipal(), ORG_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(tariff.listTariffs).not.toHaveBeenCalled();
    expect(auditStore.record).toHaveBeenCalled();
  });

  it('fails closed on invalid custom grant data', async () => {
    const { controller, tariff } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'BILLING' }),
        readCustomOrganizationGrants: vi.fn().mockResolvedValue(['platform:billing:read']),
      },
    });

    await expect(controller.listTariffs(makePrincipal(), ORG_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(tariff.listTariffs).not.toHaveBeenCalled();
  });

  it('serializes exact minor-unit strings and exposes only permitted fields', async () => {
    const leaky = [
      {
        ...TARIFFS[1],
        // Not part of ListedTariff: must never reach the wire.
        providerCostMinor: 777n,
        createdById: 'someone-else',
      },
    ];
    const { controller } = makeController({
      organizationStore: {
        findMembership: vi.fn().mockResolvedValue({ role: 'BILLING' }),
      },
      tariff: { listTariffs: vi.fn().mockResolvedValue(leaky) },
    });

    const result = await controller.listTariffs(makePrincipal(), ORG_ID);

    expect(result).toHaveLength(1);
    expect(result[0]?.customerChargeMinor).toBe('9223372036854775807');
    expect(Object.keys(result[0] ?? {}).sort()).toEqual(
      [
        'currency',
        'customerChargeMinor',
        'effectiveFrom',
        'effectiveUntil',
        'id',
        'name',
        'provider',
        'ratePerSecondMinor',
        'status',
      ].sort(),
    );
  });

  it('requires billing:update organization permission for tariff mutations', () => {
    expect(
      Reflect.getMetadata(ORGANIZATION_PERMISSION, TariffController.prototype.createTariff),
    ).toBe('billing:update');
    expect(
      Reflect.getMetadata(ORGANIZATION_PERMISSION, TariffController.prototype.updateTariffStatus),
    ).toBe('billing:update');

    const createGuards = (Reflect.getMetadata(GUARDS_METADATA, TariffController.prototype.createTariff) ??
      []) as readonly unknown[];
    expect(createGuards).toContain(SessionGuard);
    expect(createGuards).toContain(OrganizationGuard);

    // Unauthenticated callers never reach listTariffs: SessionGuard runs first.
    const listGuards = (Reflect.getMetadata(GUARDS_METADATA, TariffController.prototype.listTariffs) ??
      []) as readonly unknown[];
    expect(listGuards).toContain(SessionGuard);
  });
});

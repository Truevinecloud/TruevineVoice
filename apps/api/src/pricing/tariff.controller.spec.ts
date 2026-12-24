import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { OrganizationGuard, PlatformGuard } from '../auth/organization.guard.js';
import {
  ACCEPTED_TERMS,
  ORGANIZATION_PERMISSION,
  PLATFORM_PERMISSION,
} from '../auth/permission.decorators.js';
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
  tariff?: {
    listTariffs?: ReturnType<typeof vi.fn>;
    findApprovedTariff?: ReturnType<typeof vi.fn>;
    createTariff?: ReturnType<typeof vi.fn>;
    updateDraftTariff?: ReturnType<typeof vi.fn>;
    updateTariffStatus?: ReturnType<typeof vi.fn>;
  };
} = {}): {
  controller: TariffController;
  organizationStore: {
    findMembership: ReturnType<typeof vi.fn>;
    findOrganizationById: ReturnType<typeof vi.fn>;
    readCustomOrganizationGrants: ReturnType<typeof vi.fn>;
  };
  auditStore: { record: ReturnType<typeof vi.fn> };
  tariff: {
    listTariffs: ReturnType<typeof vi.fn>;
    findApprovedTariff: ReturnType<typeof vi.fn>;
    createTariff: ReturnType<typeof vi.fn>;
    updateDraftTariff: ReturnType<typeof vi.fn>;
    updateTariffStatus: ReturnType<typeof vi.fn>;
  };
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
  const tariff = {
    listTariffs: vi.fn().mockResolvedValue(TARIFFS),
    findApprovedTariff: vi.fn().mockResolvedValue(undefined),
    createTariff: vi.fn().mockResolvedValue({ id: 'new-tariff' }),
    updateDraftTariff: vi.fn().mockResolvedValue(undefined),
    updateTariffStatus: vi.fn().mockResolvedValue(undefined),
    ...overrides.tariff,
  };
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

  it('refuses platform reads of a suspended organization', async () => {
    const { controller, tariff } = makeController({
      organizationStore: {
        findOrganizationById: vi.fn().mockResolvedValue({
          id: ORG_ID,
          name: 'Test Org',
          slug: 'test-org',
          suspendedAt: new Date(),
        }),
      },
    });

    await expect(
      controller.listTariffs(makePrincipal({ platformRole: 'BILLING_ADMIN' }), ORG_ID),
    ).rejects.toThrow(ForbiddenException);
    expect(tariff.listTariffs).not.toHaveBeenCalled();
  });

  it('refuses platform reads of an organization that does not exist', async () => {
    const { controller, tariff } = makeController({
      organizationStore: { findOrganizationById: vi.fn().mockResolvedValue(undefined) },
    });

    await expect(
      controller.listTariffs(makePrincipal({ platformRole: 'BILLING_ADMIN' }), ORG_ID),
    ).rejects.toThrow(NotFoundException);
    expect(tariff.listTariffs).not.toHaveBeenCalled();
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

    expect(organizationStore.readCustomOrganizationGrants).toHaveBeenCalledWith(ORG_ID, 'user-1');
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

  it('publishes the currently effective approved tariff with an exact 60-second illustration', async () => {
    const { controller, tariff } = makeController({
      tariff: {
        findApprovedTariff: vi.fn().mockResolvedValue({
          ...TARIFFS[0],
          status: undefined,
        }),
      },
    });

    const result = await controller.publishedVoicePricing({ organizationId: ORG_ID });

    expect(result).toEqual({
      status: 'PUBLISHED',
      tariff: {
        id: 'tariff-1',
        name: 'Standard',
        currency: 'UGX',
        ratePerSecondMinor: '10',
        fixedChargeMinor: '1000',
        estimated60SecondMinor: '1600',
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveUntil: null,
      },
    });
    expect(tariff.findApprovedTariff).toHaveBeenCalledWith(ORG_ID, expect.any(Date));
  });

  it('fails closed when there is no approved tariff or its illustration would overflow', async () => {
    const noTariff = makeController();
    await expect(noTariff.controller.publishedVoicePricing({ organizationId: ORG_ID })).resolves.toEqual({
      status: 'UNAVAILABLE',
    });

    const overflow = makeController({
      tariff: {
        findApprovedTariff: vi.fn().mockResolvedValue({
          ...TARIFFS[1],
          customerChargeMinor: 9_223_372_036_854_775_807n,
          ratePerSecondMinor: 1n,
        }),
      },
    });
    await expect(
      overflow.controller.publishedVoicePricing({ organizationId: ORG_ID }),
    ).resolves.toEqual({ status: 'UNAVAILABLE' });
  });

  it('protects published pricing with session, organization, CSRF, terms and billing-read metadata', () => {
    const handler = TariffController.prototype.publishedVoicePricing;
    const guards = (Reflect.getMetadata(GUARDS_METADATA, handler) ?? []) as readonly unknown[];

    expect(guards).toEqual(expect.arrayContaining([SessionGuard, OrganizationGuard, CsrfGuard]));
    expect(Reflect.getMetadata(ACCEPTED_TERMS, handler)).toBe(true);
    expect(Reflect.getMetadata(ORGANIZATION_PERMISSION, handler)).toBe('billing:read');
    expect(Reflect.getMetadata(PLATFORM_PERMISSION, handler)).toBeUndefined();
  });

  it('requires billing:update organization permission for tariff mutations', () => {
    for (const handler of [
      'createTariff',
      'updateDraftTariff',
      'updateTariffStatus',
    ] as const) {
      expect(
        Reflect.getMetadata(ORGANIZATION_PERMISSION, TariffController.prototype[handler]),
      ).toBe('billing:update');
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION, TariffController.prototype[handler]),
      ).toBeUndefined();

      const guards = (Reflect.getMetadata(GUARDS_METADATA, TariffController.prototype[handler]) ??
        []) as readonly unknown[];
      expect(guards).toContain(SessionGuard);
      expect(guards).toContain(OrganizationGuard);
      expect(guards).toContain(CsrfGuard);
    }

    // Unauthenticated callers never reach listTariffs: SessionGuard runs first.
    const listGuards = (Reflect.getMetadata(GUARDS_METADATA, TariffController.prototype.listTariffs) ??
      []) as readonly unknown[];
    expect(listGuards).toContain(SessionGuard);
  });

  it('declares platform:billing:write and PlatformGuard on platform tariff mutations', () => {
    for (const handler of [
      'createPlatformTariff',
      'updatePlatformDraftTariff',
      'updatePlatformTariffStatus',
    ] as const) {
      expect(
        Reflect.getMetadata(PLATFORM_PERMISSION, TariffController.prototype[handler]),
      ).toBe('platform:billing:write');
      // Platform authority is never expressed as an organization permission.
      expect(
        Reflect.getMetadata(ORGANIZATION_PERMISSION, TariffController.prototype[handler]),
      ).toBeUndefined();

      const guards = (Reflect.getMetadata(GUARDS_METADATA, TariffController.prototype[handler]) ??
        []) as readonly unknown[];
      expect(guards).toContain(SessionGuard);
      expect(guards).toContain(PlatformGuard);
      expect(guards).toContain(CsrfGuard);
    }
  });

  it('rejects a malformed rate with 400 instead of an uncaught BigInt error', async () => {
    const { controller, tariff } = makeController();

    await expect(
      controller.createTariff({ organizationId: ORG_ID }, { userId: 'user-1' }, {
        ...TARIFF_BODY,
        ratePerSecondMinor: 'not-a-number',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(tariff.createTariff).not.toHaveBeenCalled();
  });
});

const TARIFF_ID = '33333333-3333-3333-3333-333333333333';
const TARIFF_BODY = {
  name: 'Standard UGX',
  currency: 'ugx',
  ratePerSecondMinor: '100',
  customerChargeMinor: '0',
  effectiveFrom: '2026-06-01T00:00:00.000Z',
  effectiveUntil: null,
  provider: 'generic',
};

describe('TariffController platform tariff writes', () => {
  it('creates without a membership and attributes the mutation to PLATFORM', async () => {
    const { controller, tariff, organizationStore } = makeController();

    const result = await controller.createPlatformTariff(
      ORG_ID,
      makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
      TARIFF_BODY,
    );

    expect(result).toEqual({ id: 'new-tariff' });
    expect(organizationStore.findMembership).not.toHaveBeenCalled();
    expect(tariff.createTariff).toHaveBeenCalledWith(
      ORG_ID,
      'user-1',
      expect.objectContaining({
        name: 'Standard UGX',
        currency: 'UGX',
        ratePerSecondMinor: 100n,
        customerChargeMinor: 0n,
        provider: 'generic',
      }),
      'PLATFORM',
    );
  });

  it('normalizes an empty provider to the provider-neutral default', async () => {
    const { controller, tariff } = makeController();

    await controller.createPlatformTariff(
      ORG_ID,
      makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
      { ...TARIFF_BODY, provider: '' },
    );

    expect(tariff.createTariff).toHaveBeenCalledWith(
      ORG_ID,
      'user-1',
      expect.objectContaining({ provider: 'generic' }),
      'PLATFORM',
    );
  });

  it('keeps PostgreSQL INT64 tariff amounts exact when parsing a platform write', async () => {
    const { controller, tariff } = makeController();

    await controller.createPlatformTariff(
      ORG_ID,
      makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
      {
        ...TARIFF_BODY,
        ratePerSecondMinor: '9007199254740993',
        customerChargeMinor: '9223372036854775807',
      },
    );

    expect(tariff.createTariff).toHaveBeenCalledWith(
      ORG_ID,
      'user-1',
      expect.objectContaining({
        ratePerSecondMinor: 9007199254740993n,
        customerChargeMinor: 9223372036854775807n,
      }),
      'PLATFORM',
    );
  });

  it('refuses an organization that does not exist', async () => {
    const { controller, tariff } = makeController({
      organizationStore: { findOrganizationById: vi.fn().mockResolvedValue(undefined) },
    });

    await expect(
      controller.createPlatformTariff(
        ORG_ID,
        makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
        TARIFF_BODY,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(tariff.createTariff).not.toHaveBeenCalled();
  });

  it('refuses a suspended organization', async () => {
    const { controller, tariff } = makeController({
      organizationStore: {
        findOrganizationById: vi.fn().mockResolvedValue({
          id: ORG_ID,
          name: 'Test Org',
          slug: 'test-org',
          suspendedAt: new Date(),
        }),
      },
    });

    await expect(
      controller.createPlatformTariff(
        ORG_ID,
        makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
        TARIFF_BODY,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(tariff.createTariff).not.toHaveBeenCalled();
  });

  it('refuses a malformed organization id before reading the store', async () => {
    const { controller, organizationStore } = makeController();

    await expect(
      controller.createPlatformTariff(
        'not-a-uuid',
        makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
        TARIFF_BODY,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(organizationStore.findOrganizationById).not.toHaveBeenCalled();
  });

  it('updates a draft through the platform route with PLATFORM audit scope', async () => {
    const { controller, tariff } = makeController();

    await controller.updatePlatformDraftTariff(
      ORG_ID,
      TARIFF_ID,
      makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
      TARIFF_BODY,
    );

    expect(tariff.updateDraftTariff).toHaveBeenCalledWith(
      ORG_ID,
      TARIFF_ID,
      'user-1',
      expect.objectContaining({ ratePerSecondMinor: 100n }),
      'PLATFORM',
    );
  });

  it('updates status through the platform route with PLATFORM audit scope', async () => {
    const { controller, tariff } = makeController();

    await controller.updatePlatformTariffStatus(
      ORG_ID,
      TARIFF_ID,
      makePrincipal({ platformRole: 'PLATFORM_OWNER' }),
      { status: 'APPROVED' },
    );

    expect(tariff.updateTariffStatus).toHaveBeenCalledWith(
      ORG_ID,
      TARIFF_ID,
      'APPROVED',
      'user-1',
      'PLATFORM',
    );
  });
});

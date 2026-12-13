import { describe, expect, it } from 'vitest';

import { resolveTariffAccess } from './tariff-access';

const ORG = 'org-1';

describe('resolveTariffAccess', () => {
  it('lets a platform owner write without any membership', () => {
    const access = resolveTariffAccess({
      organizationId: ORG,
      platformRole: 'PLATFORM_OWNER',
      memberships: [],
    });

    expect(access).toEqual({
      organizationName: '',
      authority: 'platform',
      canWrite: true,
      writeBasePath: `/platform/billing/organizations/${ORG}/tariffs`,
    });
  });

  it('prefers platform authority when the caller is also an organization billing member', () => {
    const access = resolveTariffAccess({
      organizationId: ORG,
      platformRole: 'PLATFORM_OWNER',
      memberships: [
        {
          organizationId: ORG,
          organizationName: 'Acme',
          permissions: ['billing:read', 'billing:update'],
        },
      ],
    });

    expect(access.authority).toBe('platform');
    expect(access.writeBasePath).toBe(`/platform/billing/organizations/${ORG}/tariffs`);
  });

  it('keeps a platform billing admin read-only for tariffs', () => {
    const access = resolveTariffAccess({
      organizationId: ORG,
      platformRole: 'BILLING_ADMIN',
      memberships: [],
    });

    expect(access.authority).toBe('none');
    expect(access.canWrite).toBe(false);
    expect(access.writeBasePath).toBeNull();
  });

  it('lets an organization billing member write through the organization route', () => {
    const access = resolveTariffAccess({
      organizationId: ORG,
      platformRole: null,
      memberships: [
        {
          organizationId: ORG,
          organizationName: 'Acme',
          permissions: ['billing:read', 'billing:update'],
        },
      ],
    });

    expect(access).toEqual({
      organizationName: 'Acme',
      authority: 'organization',
      canWrite: true,
      writeBasePath: `/admin/organizations/${ORG}/tariffs`,
    });
  });

  it('denies an organization admin without billing:update', () => {
    const access = resolveTariffAccess({
      organizationId: ORG,
      platformRole: null,
      memberships: [
        {
          organizationId: ORG,
          organizationName: 'Acme',
          permissions: ['organization:read', 'member:update'],
        },
      ],
    });

    expect(access.authority).toBe('none');
    expect(access.canWrite).toBe(false);
  });

  it('ignores an unknown platform role string', () => {
    const access = resolveTariffAccess({
      organizationId: ORG,
      platformRole: 'SUPERUSER',
      memberships: [],
    });

    expect(access.authority).toBe('none');
    expect(access.canWrite).toBe(false);
  });

  it('matches only the requested organization membership', () => {
    const access = resolveTariffAccess({
      organizationId: ORG,
      platformRole: null,
      memberships: [
        {
          organizationId: 'other-org',
          organizationName: 'Other',
          permissions: ['billing:update'],
        },
      ],
    });

    expect(access.organizationName).toBe('');
    expect(access.authority).toBe('none');
  });
});

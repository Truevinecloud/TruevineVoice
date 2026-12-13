/**
 * Which authority may mutate an organization's voice tariffs.
 *
 * Two disjoint authorities exist:
 *
 * 1. A customer-organization membership holding `billing:update`, which uses
 *    the `/admin/organizations/...` routes.
 * 2. A platform role holding `platform:billing:write`, which uses the
 *    `/platform/billing/organizations/...` routes and needs no membership.
 *
 * Platform authority wins when both are present so the mutation is attributed
 * to the platform audit scope the operator is acting in. The `platformRole`
 * value comes off the wire and is validated here rather than trusted.
 */

import { canActAsPlatform, PLATFORM_ROLES, type PlatformRole } from '@truevine/auth/client';

export type TariffMembership = {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly permissions: readonly string[];
};

export type TariffAccess = {
  readonly organizationName: string;
  readonly authority: 'platform' | 'organization' | 'none';
  readonly canWrite: boolean;
  /** Base path for tariff mutations; `null` exactly when `canWrite` is false. */
  readonly writeBasePath: string | null;
};

function platformRoleOf(value: string | null): PlatformRole | null {
  if (!value) return null;
  return (PLATFORM_ROLES as readonly string[]).includes(value) ? (value as PlatformRole) : null;
}

export function resolveTariffAccess(input: {
  readonly organizationId: string;
  readonly platformRole: string | null;
  readonly memberships: readonly TariffMembership[];
}): TariffAccess {
  const membership = input.memberships.find(
    (candidate) => candidate.organizationId === input.organizationId,
  );
  const permissions = Array.isArray(membership?.permissions) ? membership.permissions : [];

  const role = platformRoleOf(input.platformRole);
  const platformWrite = role !== null && canActAsPlatform(role, 'platform:billing:write');
  const organizationWrite = permissions.includes('billing:update');

  const authority = platformWrite ? 'platform' : organizationWrite ? 'organization' : 'none';

  return {
    organizationName: membership?.organizationName ?? '',
    authority,
    canWrite: authority !== 'none',
    writeBasePath:
      authority === 'platform'
        ? `/platform/billing/organizations/${input.organizationId}/tariffs`
        : authority === 'organization'
          ? `/admin/organizations/${input.organizationId}/tariffs`
          : null,
  };
}

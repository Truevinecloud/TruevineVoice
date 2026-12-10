import { can, ORGANIZATION_PERMISSIONS, ORGANIZATION_ROLE_PERMISSIONS, ORGANIZATION_ROLES, type OrganizationPermission, type OrganizationRole, isCustomDelegablePermission, CUSTOM_ROLE_DELEGABLE_PERMISSIONS } from '@truevine/auth';

export const CUSTOM_DELEGABLE_PERMISSIONS = CUSTOM_ROLE_DELEGABLE_PERMISSIONS;
export const isCustomDelegable = isCustomDelegablePermission;

const registry: ReadonlySet<string> = new Set(ORGANIZATION_PERMISSIONS);

export function effectiveOrganizationPermissions(
  role: OrganizationRole,
  grants: readonly unknown[],
): readonly OrganizationPermission[] {
  if (!grants.every((grant) => typeof grant === 'string' && registry.has(grant))) {
    throw new Error('Invalid organization permission lookup.');
  }
  return ORGANIZATION_PERMISSIONS.filter(
    (permission) =>
      ORGANIZATION_ROLE_PERMISSIONS[role as (typeof ORGANIZATION_ROLES)[number]].includes(permission) ||
      (isCustomDelegable(permission) && grants.includes(permission)),
  );
}

export async function checkEffectiveOrganizationPermission(
  role: OrganizationRole,
  permission: OrganizationPermission,
  load: () => Promise<readonly unknown[]>,
): Promise<'allowed' | 'insufficient_permission' | 'custom_grants_unavailable'> {
  if (can(role, permission)) return 'allowed';
  if (!isCustomDelegable(permission)) return 'insufficient_permission';
  try {
    return effectiveOrganizationPermissions(role, await load()).includes(permission)
      ? 'allowed'
      : 'insufficient_permission';
  } catch {
    return 'custom_grants_unavailable';
  }
}

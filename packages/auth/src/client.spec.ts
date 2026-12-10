import { describe, expect, it } from 'vitest';

import * as client from './client.js';
import * as permissions from './permissions.js';

describe('@truevine/auth/client boundary', () => {
  it('exposes the browser-safe authorization vocabulary', () => {
    expect(client.can).toBe(permissions.can);
    expect(client.canActAsPlatform).toBe(permissions.canActAsPlatform);
    expect(client.canDelegate).toBe(permissions.canDelegate);
    expect(client.delegableRoles).toBe(permissions.delegableRoles);
    expect(client.ORGANIZATION_ROLE_PERMISSIONS).toBe(permissions.ORGANIZATION_ROLE_PERMISSIONS);
    expect(client.PLATFORM_ROLES).toBe(permissions.PLATFORM_ROLES);
    expect(client.isCustomDelegablePermission).toBe(permissions.isCustomDelegablePermission);
  });

  it('does not leak server-only token helpers into the client entry point', () => {
    const runtimeExports = Object.keys(client);
    for (const serverOnly of ['generateToken', 'hashToken', 'digestsMatch']) {
      expect(runtimeExports).not.toContain(serverOnly);
    }
    expect(client).not.toHaveProperty('generateToken');
    expect(client).not.toHaveProperty('hashToken');
  });

  it('keeps client permission checks usable without server modules', () => {
    expect(client.can('OWNER', 'organization:read')).toBe(true);
    expect(client.can('VIEWER', 'campaign:create')).toBe(false);
    expect(client.delegableRoles('OWNER')).toContain('ADMIN');
  });
});

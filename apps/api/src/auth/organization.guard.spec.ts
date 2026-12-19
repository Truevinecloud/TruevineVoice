import { describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';

import { RequireOrganizationPermission } from './permission.decorators.js';
import { OrganizationGuard } from './organization.guard.js';
import { PRINCIPAL, type AuthenticatedRequest } from './principal.js';
import {
  FakeAuditStore,
  FakeAuthStore,
  FakeOrganizationStore,
  aMembership,
} from '../../test/fakes/auth.fakes.js';

function contextFor(
  request: AuthenticatedRequest,
  handler: () => void,
): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => class TestController {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function makeGuard(grants: readonly string[] = []) {
  const organizations = new FakeOrganizationStore();
  const auth = new FakeAuthStore();
  const audit = new FakeAuditStore();
  const userId = 'user-1';
  const organizationId = 'org-1';
  organizations.memberships.push(
    aMembership({ organizationId, userId, role: 'VIEWER' }),
  );
  organizations.customGrants.set(`${organizationId}:${userId}`, grants);

  const guard = new OrganizationGuard(organizations, auth, audit, 'terms-v1');
  const request: AuthenticatedRequest = {
    params: { organizationId },
    [PRINCIPAL]: {
      userId,
      email: 'viewer@example.invalid',
      sessionId: 'session-1',
      platformRole: null,
    },
  };
  const handler = () => undefined;
  RequireOrganizationPermission('campaign:create')(handler);

  return {
    guard,
    request,
    handler,
    audit,
    organizations,
  };
}

describe('OrganizationGuard custom-role authorization', () => {
  it('allows a member through a current delegable custom grant', async () => {
    const { guard, request, handler } = makeGuard(['campaign:create']);

    await expect(guard.canActivate(contextFor(request, handler))).resolves.toBe(true);
    expect(request.organizationContext).toEqual({
      organizationId: 'org-1',
      role: 'VIEWER',
    });
  });

  it('denies the same route immediately after the grant is revoked', async () => {
    const { guard, request, handler, organizations, audit } = makeGuard([
      'campaign:create',
    ]);

    await expect(guard.canActivate(contextFor(request, handler))).resolves.toBe(true);
    organizations.customGrants.set('org-1:user-1', []);

    const nextRequest: AuthenticatedRequest = {
      ...request,
      [PRINCIPAL]: { ...request[PRINCIPAL]! },
    };
    await expect(
      guard.canActivate(contextFor(nextRequest, handler)),
    ).rejects.toMatchObject({ status: 403 });
    expect(audit.events.at(-1)?.metadata).toMatchObject({
      reason: 'insufficient_permission',
    });
  });

  it('does not use a grant from another organization or user', async () => {
    const { guard, request, handler, organizations } = makeGuard();
    organizations.customGrants.set('org-other:user-1', ['campaign:create']);
    organizations.customGrants.set('org-1:user-other', ['campaign:create']);

    await expect(guard.canActivate(contextFor(request, handler))).rejects.toMatchObject({
      status: 403,
    });
  });

  it('fails closed when the custom grant lookup is unavailable', async () => {
    const { guard, request, handler, organizations, audit } = makeGuard();
    organizations.readCustomOrganizationGrants = async () => {
      throw new Error('lookup unavailable');
    };

    await expect(guard.canActivate(contextFor(request, handler))).rejects.toMatchObject({
      status: 403,
    });
    expect(audit.events.at(-1)?.metadata).toMatchObject({
      reason: 'custom_grants_unavailable',
    });
  });
});

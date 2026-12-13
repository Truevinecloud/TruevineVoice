import { describe, expect, it, vi } from 'vitest';

import { PlatformAdminService } from './platform-admin.service.js';
import type { PlatformAdminStore } from './platform-admin.store.js';
import type { PlatformCustomerUserStore } from './platform-user.store.js';

const assignment = {
  userId: 'user-1',
  email: 'owner@example.invalid',
  status: 'ACTIVE' as const,
  role: 'PLATFORM_OWNER' as const,
  grantedByUserId: 'actor-1',
  grantedAt: new Date('2026-11-04T00:00:00Z'),
  revokedAt: null,
};

function service(
  storeOverrides: Partial<PlatformAdminStore> = {},
  emailSender: { send: ReturnType<typeof vi.fn> } | undefined = undefined,
) {
  const store: PlatformAdminStore = {
    listAssignments: vi.fn(async () => [assignment]),
    findUser: vi.fn(async () => ({ id: '11111111-2222-4333-8444-555555555555', email: 'target@example.invalid', status: 'ACTIVE' as const })),
    searchEligibleUsers: vi.fn(async () => []),
    grantRole: vi.fn(async () => ({ ...assignment, userId: '11111111-2222-4333-8444-555555555555', email: 'target@example.invalid', role: 'AUDITOR' as const })),
    revokeRole: vi.fn(async () => 'revoked' as const),
    setUserSuspended: vi.fn(async () => 'suspended' as const),
    countActiveOwners: vi.fn(async () => 1),
    listInvitations: vi.fn(async () => []),
    createInvitation: vi.fn(async () => ({
      id: 'invitation-1',
      email: 'target@example.invalid',
      role: 'AUDITOR' as const,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      expiresAt: new Date('2026-01-08T00:00:00Z'),
      acceptedAt: null,
      revokedAt: null,
      supersededAt: null,
      deliveryStatus: 'PENDING' as const,
      deliveryFailureCode: null,
      lastSentAt: null,
    })),
    findInvitationByTokenHash: vi.fn(async () => undefined),
    markInvitationDelivery: vi.fn(async () => undefined),
    revokeInvitation: vi.fn(async () => true),
    acceptInvitation: vi.fn(async () => ({ ok: true as const, userId: 'user-1' })),
    ...storeOverrides,
  };
  const customerUsers: PlatformCustomerUserStore = {
    listUsers: vi.fn(async () => []),
    listOrganizations: vi.fn(async () => []),
    findUser: vi.fn(async () => ({
      id: '11111111-2222-4333-8444-555555555555',
      email: 'target@example.invalid',
      firstName: 'Target',
      lastName: 'User',
      emailVerified: true,
      status: 'ACTIVE' as const,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      lastUsedAt: null,
      platformRole: 'AUDITOR',
      memberships: [],
    })),
    updateProfile: vi.fn(async () => undefined),
    setSuspended: vi.fn(async () => 'changed' as const),
    revokeSessions: vi.fn(async () => 2),
    changeMembershipRole: vi.fn(async () => 'changed' as const),
    removeMembership: vi.fn(async () => 'removed' as const),
    issueInvitation: vi.fn(async () => ({
      organizationName: 'Test',
      email: 'target@example.invalid',
      role: 'VIEWER' as const,
      rawToken: 'raw-token',
      expiresAt: new Date('2026-01-02T00:00:00Z'),
    })),
    issuePasswordReset: vi.fn(async () => ({ email: 'target@example.invalid', rawToken: 'raw-token' })),
    issueVerification: vi.fn(async () => ({ email: 'target@example.invalid', rawToken: 'raw-token' })),
  };
  const audit = { recordIdentity: vi.fn(async () => undefined) };
  return {
    service: new PlatformAdminService(
      store,
      audit as never,
      customerUsers,
      emailSender as never,
      'https://voice.example.test',
    ),
    store,
    audit,
    customerUsers,
  };
}

describe('PlatformAdminService', () => {
  it('lists assignments and records an audit event', async () => {
    const state = service();
    const result = await state.service.listAssignments('actor-1');
    expect(result).toHaveLength(1);
    expect(state.audit.recordIdentity).toHaveBeenCalled();
  });

  it('creates a separate seven-day platform invitation and records delivery state', async () => {
    const sender = {
      send: vi.fn(async (message: { template: string; to: string; body: string }) => ({
        template: message.template as never,
        to: message.to,
        bodyFingerprint: 'redacted',
        delivered: true,
        transport: 'development' as const,
      })),
    };
    const state = service({
      createInvitation: vi.fn(async (input) => ({
        id: 'invitation-1',
        email: input.email,
        role: input.role,
        createdAt: new Date(),
        expiresAt: input.expiresAt,
        acceptedAt: null,
        revokedAt: null,
        supersededAt: null,
        deliveryStatus: 'PENDING' as const,
        deliveryFailureCode: null,
        lastSentAt: null,
      })),
    }, sender);
    const result = await state.service.invitePlatformAdministrator('actor-1', {
      email: 'new-admin@example.invalid',
      role: 'AUDITOR',
    });
    expect(result.status).toBe('PENDING');
    expect(new Date(result.expiresAt).getTime() - Date.now()).toBeGreaterThan(6 * 24 * 60 * 60 * 1_000);
    expect(sender.send).toHaveBeenCalledWith(expect.objectContaining({
      template: 'platform-admin-invitation',
      to: 'new-admin@example.invalid',
    }));
    expect(state.store.markInvitationDelivery).toHaveBeenCalledWith(expect.objectContaining({
      invitationId: 'invitation-1',
      delivered: true,
    }));
  });

  it('updates administrator profile fields through the scoped user store', async () => {
    const state = service();
    await state.service.updateAdministrator(
      'actor-1',
      '11111111-2222-4333-8444-555555555555',
      {
        firstName: 'Updated',
        reason: { reasonCode: 'correction', justification: 'Corrected profile' },
      },
    );
    expect(state.customerUsers.updateProfile).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: 'actor-1',
      userId: '11111111-2222-4333-8444-555555555555',
      firstName: 'Updated',
      reasonCode: 'correction',
      justification: 'Corrected profile',
    }));
  });

  it('revokes sessions only for an existing platform administrator', async () => {
    const state = service();
    await expect(
      state.service.revokeAdministratorSessions(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        { reasonCode: 'security_incident', justification: 'Session incident' },
      ),
    ).resolves.toEqual({ revoked: 2 });
    expect(state.customerUsers.revokeSessions).toHaveBeenCalled();
  });

  it('refuses invalid role grants', async () => {
    const state = service();
    await expect(
      state.service.grantRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        'NOT_A_ROLE',
        { reasonCode: 'routine_administration' },
      ),
    ).rejects.toBeTruthy();
    expect(state.store.grantRole).not.toHaveBeenCalled();
  });

  it('requires a valid reason before granting a role', async () => {
    const state = service();
    await expect(
      state.service.grantRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        'AUDITOR',
        undefined,
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      state.service.grantRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        'AUDITOR',
        { reasonCode: 'not_a_reason', justification: 'Reviewed request' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(state.store.grantRole).not.toHaveBeenCalled();
  });

  it('requires a justification, not only a reason code, for role changes (W6-05)', async () => {
    const state = service();
    await expect(
      state.service.grantRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        'AUDITOR',
        { reasonCode: 'routine_administration' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      state.service.grantRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        'AUDITOR',
        { reasonCode: 'routine_administration', justification: '   ' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      state.service.revokeRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        { reasonCode: 'routine_administration' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(state.store.grantRole).not.toHaveBeenCalled();
    expect(state.store.revokeRole).not.toHaveBeenCalled();
  });

  it('refuses to grant a platform role to the acting administrator themselves', async () => {
    const state = service();
    await expect(
      state.service.grantRole(
        '11111111-2222-4333-8444-555555555555',
        '11111111-2222-4333-8444-555555555555',
        'PLATFORM_OWNER',
        { reasonCode: 'security_incident', justification: 'Incident review' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(state.store.grantRole).not.toHaveBeenCalled();
  });

  it('maps duplicate and last-owner grant refusals from the store to 409', async () => {
    const duplicate = service({ grantRole: vi.fn(async () => 'already_assigned' as const) });
    await expect(
      duplicate.service.grantRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        'AUDITOR',
        { reasonCode: 'routine_administration', justification: 'Rotation' },
      ),
    ).rejects.toMatchObject({ status: 409 });

    const lastOwner = service({ grantRole: vi.fn(async () => 'last_owner' as const) });
    await expect(
      lastOwner.service.grantRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        'AUDITOR',
        { reasonCode: 'routine_administration', justification: 'Rotation' },
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('passes a validated reason to the store, which commits the audit', async () => {
    const state = service();
    await state.service.grantRole(
      'actor-1',
      '11111111-2222-4333-8444-555555555555',
      'AUDITOR',
      { reasonCode: 'security_incident', justification: '  Incident review  ' },
    );
    expect(state.store.grantRole).toHaveBeenCalledWith({
      userId: '11111111-2222-4333-8444-555555555555',
      role: 'AUDITOR',
      grantedByUserId: 'actor-1',
      reason: { reasonCode: 'security_incident', justification: 'Incident review' },
    });
    // The service must not write a second, post-commit record for the same change.
    expect(state.audit.recordIdentity).not.toHaveBeenCalled();
  });

  it('revokes a role and passes the actor and reason to the store', async () => {
    const state = service();
    const result = await state.service.revokeRole(
      'actor-1',
      '11111111-2222-4333-8444-555555555555',
      { reasonCode: 'customer_request', justification: 'Customer asked us to remove access' },
    );
    expect(result).toMatchObject({ revoked: true });
    expect(state.store.revokeRole).toHaveBeenCalledWith(
      '11111111-2222-4333-8444-555555555555',
      'actor-1',
      { reasonCode: 'customer_request', justification: 'Customer asked us to remove access' },
    );
    expect(state.audit.recordIdentity).not.toHaveBeenCalled();
  });

  it('disables and reactivates administrator accounts with a mandatory reason', async () => {
    const state = service();
    const disabled = await state.service.setUserSuspended(
      'actor-1',
      '11111111-2222-4333-8444-555555555555',
      true,
      { reasonCode: 'security_incident', justification: 'Credential incident review' },
    );
    expect(disabled).toEqual({
      userId: '11111111-2222-4333-8444-555555555555',
      status: 'SUSPENDED',
      changed: true,
    });
    expect(state.store.setUserSuspended).toHaveBeenCalledWith({
      userId: '11111111-2222-4333-8444-555555555555',
      actorUserId: 'actor-1',
      suspended: true,
      reason: { reasonCode: 'security_incident', justification: 'Credential incident review' },
    });
    // The store commits its own audit record; the service must not add one.
    expect(state.audit.recordIdentity).not.toHaveBeenCalled();

    await expect(
      state.service.setUserSuspended('actor-1', '11111111-2222-4333-8444-555555555555', false, {
        reasonCode: 'correction',
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refuses self-suspension before reaching the store', async () => {
    const state = service();
    await expect(
      state.service.setUserSuspended(
        '11111111-2222-4333-8444-555555555555',
        '11111111-2222-4333-8444-555555555555',
        true,
        { reasonCode: 'security_incident', justification: 'Incident review' },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(state.store.setUserSuspended).not.toHaveBeenCalled();
  });

  it('reports an idempotent repeat suspension as unchanged and maps last-owner to 409', async () => {
    const repeat = service({ setUserSuspended: vi.fn(async () => 'already_suspended' as const) });
    await expect(
      repeat.service.setUserSuspended(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        true,
        { reasonCode: 'security_incident', justification: 'Incident review' },
      ),
    ).resolves.toMatchObject({ status: 'SUSPENDED', changed: false });

    const lastOwner = service({ setUserSuspended: vi.fn(async () => 'last_owner' as const) });
    await expect(
      lastOwner.service.setUserSuspended(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        true,
        { reasonCode: 'security_incident', justification: 'Incident review' },
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('exposes the registry effective permissions for the operator role', () => {
    const state = service();
    expect(state.service.operatorContext('PLATFORM_OWNER').permissions).toContain(
      'platform:admin:manage',
    );
    expect(state.service.operatorContext('AUDITOR').permissions).not.toContain(
      'platform:admin:manage',
    );
    expect(state.service.operatorContext(null)).toEqual({ platformRole: null, permissions: [] });
  });

  it('refuses to remove the last active platform owner', async () => {
    const state = service({ revokeRole: vi.fn(async () => 'last_owner' as const) });
    await expect(
      state.service.revokeRole(
        'actor-1',
        '11111111-2222-4333-8444-555555555555',
        { reasonCode: 'routine_administration', justification: 'Owner rotation' },
      ),
    ).rejects.toBeTruthy();
  });
});

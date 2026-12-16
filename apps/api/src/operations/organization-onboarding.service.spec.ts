import { describe, expect, it, vi } from 'vitest';
import { OrganizationOnboardingService } from './organization-onboarding.service.js';

function service() {
  const store = {
    create: vi.fn(async (input: { organizationName: string; ownerEmail: string }) => ({
      organizationId: 'org-1',
      organizationName: input.organizationName,
      invitationId: 'invite-1',
      ownerEmail: input.ownerEmail,
      rawToken: 'opaque-token',
      expiresAt: new Date('2026-12-20T00:00:00Z'),
    })),
    listInvitations: vi.fn(async () => []),
    revokeInvitation: vi.fn(async () => true),
    resendInvitation: vi.fn(),
  };
  const emailSender = { send: vi.fn(async () => undefined) };
  const onboarding = new OrganizationOnboardingService(
    store as never,
    emailSender as never,
    'https://app.example.test',
  );
  return { onboarding, store, emailSender };
}

describe('OrganizationOnboardingService', () => {
  it('normalizes onboarding input and reports invitation delivery', async () => {
    const state = service();
    const result = await state.onboarding.create('operator-1', {
      idempotencyKey: 'onboarding-key-123456',
      organizationName: ' Acme ',
      businessEmail: 'BUSINESS@example.com',
      ownerEmail: 'Owner@example.com',
      billingName: 'Acme Billing',
      billingEmail: 'billing@example.com',
      billingAddress: 'Kampala',
      currency: 'UGX',
    });
    expect(state.store.create).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: 'operator-1',
      organizationName: 'Acme',
      businessEmail: 'business@example.com',
      ownerEmail: 'owner@example.com',
      idempotencyKey: 'onboarding-key-123456',
    }));
    expect(result).toMatchObject({ organizationId: 'org-1', invitationStatus: 'sent' });
  });

  it('keeps the organization result when email delivery fails', async () => {
    const state = service();
    state.emailSender.send.mockRejectedValueOnce(new Error('delivery unavailable'));
    const result = await state.onboarding.create('operator-1', {
      idempotencyKey: 'onboarding-key-123456',
      organizationName: 'Acme',
      businessEmail: 'business@example.com',
      ownerEmail: 'owner@example.com',
      billingName: 'Acme Billing',
      billingEmail: 'billing@example.com',
      billingAddress: 'Kampala',
      currency: 'UGX',
    });
    expect(result.invitationStatus).toBe('delivery_failed');
  });

  it('rejects unsupported currencies before persistence', async () => {
    const state = service();
    await expect(state.onboarding.create('operator-1', {
      idempotencyKey: 'onboarding-key-123456',
      organizationName: 'Acme',
      businessEmail: 'business@example.com',
      ownerEmail: 'owner@example.com',
      billingName: 'Acme Billing',
      billingEmail: 'billing@example.com',
      billingAddress: 'Kampala',
      currency: 'USD' as 'UGX',
    })).rejects.toMatchObject({ status: 400 });
    expect(state.store.create).not.toHaveBeenCalled();
  });

  it('maps a resend of a non-outstanding invitation to a conflict', async () => {
    const state = service();
    state.store.resendInvitation.mockRejectedValueOnce(new Error('invitation_not_outstanding'));

    await expect(
      state.onboarding.resendInvitation('org-1', 'invite-1', 'operator-1'),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        error: {
          code: 'invitation_not_outstanding',
        },
      },
    });
  });
});

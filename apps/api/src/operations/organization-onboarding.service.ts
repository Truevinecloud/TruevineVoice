import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { checkEmail, INVITATION_TTL_MS } from '@truevine/auth';
import { invitationMessage, type EmailSender } from '@truevine/messaging';

import { EMAIL_SENDER, WEB_PUBLIC_URL } from '../auth/tokens.js';
import { ORGANIZATION_ONBOARDING_STORE } from './tokens.js';
import {
  OrganizationOnboardingStore,
  type OrganizationOnboardingInput,
} from './organization-onboarding.store.js';

@Injectable()
export class OrganizationOnboardingService {
  constructor(
    @Inject(ORGANIZATION_ONBOARDING_STORE)
    private readonly onboarding: OrganizationOnboardingStore,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
    @Inject(WEB_PUBLIC_URL) private readonly webPublicUrl: string,
  ) {}

  async create(
    actorUserId: string,
    raw: Omit<
      OrganizationOnboardingInput,
      'actorUserId' | 'ownerEmail' | 'businessEmail' | 'billingEmail' | 'idempotencyKey'
    > & {
      readonly businessEmail?: unknown;
      readonly ownerEmail?: unknown;
      readonly billingEmail?: unknown;
      readonly idempotencyKey: string;
    },
  ) {
    const organizationName = this.text(raw.organizationName, 'organizationName', 200);
    const businessEmail = this.email(raw.businessEmail);
    const ownerEmail = this.email(raw.ownerEmail);
    const billingEmail = this.email(raw.billingEmail);
    const billingName = this.text(raw.billingName, 'billingName', 200);
    const billingAddress = this.text(raw.billingAddress, 'billingAddress', 500);
    if (!/^[\x21-\x7e]{16,128}$/.test(raw.idempotencyKey)) {
      throw new BadRequestException({
        error: { code: 'invalid_idempotency_key', message: 'A valid idempotency key is required.' },
      });
    }
    if (raw.currency !== 'UGX') {
      throw new BadRequestException({
        error: { code: 'unsupported_currency', message: 'Only UGX is currently supported.' },
      });
    }

    let result;
    try {
      result = await this.onboarding.create({
        ...raw,
        actorUserId,
        organizationName,
        businessEmail,
        ownerEmail,
        billingEmail,
        billingName,
        billingAddress,
        currency: 'UGX',
        idempotencyKey: raw.idempotencyKey,
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'existing_user_requires_selection') {
        throw new ConflictException({
          error: {
            code: 'existing_user_requires_selection',
            message: 'Select the existing user explicitly before onboarding.',
          },
        });
      }
      if (error instanceof Error && error.message === 'existing_user_email_mismatch') {
        throw new BadRequestException({
          error: {
            code: 'existing_user_email_mismatch',
            message: 'The selected user email does not match the owner email.',
          },
        });
      }
      if (error instanceof Error && error.message === 'onboarding_already_submitted') {
        throw new ConflictException({
          error: {
            code: 'onboarding_already_submitted',
            message: 'This onboarding request was already submitted.',
          },
        });
      }
      throw error;
    }

    try {
      await this.emailSender.send(
        invitationMessage({
          to: result.ownerEmail,
          organizationName: result.organizationName,
          role: 'owner',
          expiresInDays: Math.round(INVITATION_TTL_MS / 86_400_000),
          acceptUrl: `${this.webPublicUrl.replace(/\/$/, '')}/accept-invite?token=${encodeURIComponent(result.rawToken)}`,
        }),
      );
      return {
        organizationId: result.organizationId,
        organizationName: result.organizationName,
        invitationId: result.invitationId,
        invitationStatus: 'sent' as const,
        expiresAt: result.expiresAt.toISOString(),
      };
    } catch {
      return {
        organizationId: result.organizationId,
        organizationName: result.organizationName,
        invitationId: result.invitationId,
        invitationStatus: 'delivery_failed' as const,
        expiresAt: result.expiresAt.toISOString(),
      };
    }
  }

  listInvitations(organizationId?: string) {
    return this.onboarding.listInvitations(organizationId);
  }

  findOwnerCandidates(email: string) {
    return this.onboarding.findOwnerCandidates(email);
  }

  async revokeInvitation(organizationId: string, invitationId: string, actorUserId: string) {
    const changed = await this.onboarding.revokeInvitation(
      organizationId,
      invitationId,
      actorUserId,
    );
    if (!changed)
      throw new ConflictException({
        error: {
          code: 'invitation_not_outstanding',
          message: 'The invitation is no longer outstanding.',
        },
      });
    return { ok: true as const };
  }

  async resendInvitation(organizationId: string, invitationId: string, actorUserId: string) {
    let invitation: Awaited<ReturnType<OrganizationOnboardingStore['resendInvitation']>>;
    try {
      invitation = await this.onboarding.resendInvitation(
        organizationId,
        invitationId,
        actorUserId,
      );
    } catch (error) {
      if (error instanceof Error && error.message === 'invitation_not_outstanding') {
        throw new ConflictException({
          error: {
            code: 'invitation_not_outstanding',
            message: 'The invitation is no longer outstanding.',
          },
        });
      }
      throw error;
    }
    let deliveryStatus: 'sent' | 'delivery_failed' = 'sent';
    try {
      await this.emailSender.send(
        invitationMessage({
          to: invitation.email,
          organizationName: invitation.organizationName,
          role: 'owner',
          expiresInDays: Math.round(INVITATION_TTL_MS / 86_400_000),
          acceptUrl: `${this.webPublicUrl.replace(/\/$/, '')}/accept-invite?token=${encodeURIComponent(invitation.rawToken)}`,
        }),
      );
    } catch {
      deliveryStatus = 'delivery_failed';
    }
    return { invitationStatus: deliveryStatus, expiresAt: invitation.expiresAt.toISOString() };
  }

  private text(value: unknown, field: string, max: number): string {
    if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > max) {
      throw new BadRequestException({
        error: { code: `invalid_${field}`, message: `${field} is required.` },
      });
    }
    return value.trim();
  }

  private email(value: unknown): string {
    if (typeof value !== 'string') {
      throw new BadRequestException({
        error: { code: 'invalid_email', message: 'A valid email is required.' },
      });
    }
    const normalized = checkEmail(value);
    if (!normalized.ok) {
      throw new BadRequestException({
        error: { code: 'invalid_email', message: 'A valid email is required.' },
      });
    }
    return normalized.value;
  }
}

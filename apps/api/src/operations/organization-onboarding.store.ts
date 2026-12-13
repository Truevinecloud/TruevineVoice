import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';
import { generateToken, hashToken, INVITATION_TTL_MS } from '@truevine/auth';
import { randomUUID } from 'node:crypto';

import { DATABASE_CLIENT } from '../tokens.js';
import { writeMutationAudit } from '../auth/sensitive-audit.js';

export interface OrganizationOnboardingInput {
  readonly organizationName: string;
  readonly businessEmail: string;
  readonly businessPhone?: string;
  readonly country?: string;
  readonly address?: string;
  readonly ownerEmail: string;
  readonly ownerFirstName?: string;
  readonly ownerLastName?: string;
  readonly ownerPhone?: string;
  readonly existingUserId?: string;
  readonly billingName: string;
  readonly billingEmail: string;
  readonly billingAddress: string;
  readonly currency: 'UGX';
  readonly actorUserId: string;
  readonly idempotencyKey: string;
}

export interface OrganizationOnboardingResult {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly invitationId: string;
  readonly ownerEmail: string;
  readonly rawToken: string;
  readonly expiresAt: Date;
}

export interface OrganizationInvitationView {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly revokedAt: string | null;
  readonly status: 'pending' | 'accepted' | 'expired' | 'revoked';
}

export interface OwnerCandidate {
  readonly id: string;
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly organizations: readonly { readonly name: string; readonly role: string }[];
}

type OnboardingClient = Pick<
  PrismaClient,
  'organization' | 'invitation' | 'user' | 'membership' | 'billingProfile' | 'securityAuditEvent'
> & {
  $transaction<T>(work: (tx: OnboardingClient) => Promise<T>): Promise<T>;
};

@Injectable()
export class OrganizationOnboardingStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: OnboardingClient) {}

  async create(input: OrganizationOnboardingInput): Promise<OrganizationOnboardingResult> {
    return this.prisma.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({
        where: input.existingUserId ? { id: input.existingUserId } : { email: input.ownerEmail },
        select: { id: true, email: true },
      });
      if (
        input.existingUserId &&
        (!owner || owner.email.toLowerCase() !== input.ownerEmail.toLowerCase())
      ) {
        throw new Error('existing_user_email_mismatch');
      }

      const existingOwner = await tx.user.findUnique({
        where: { email: input.ownerEmail },
        select: { id: true, email: true },
      });
      if (existingOwner && !input.existingUserId)
        throw new Error('existing_user_requires_selection');
      if (owner) {
        const memberships = await tx.membership.count({ where: { userId: owner.id } });
        void memberships;
      }
      const duplicate = await tx.organization.findUnique({
        where: { onboardingKey: input.idempotencyKey },
        select: { id: true },
      });
      if (duplicate) throw new Error('onboarding_already_submitted');

      const baseSlug =
        input.organizationName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 54) || 'organization';
      const id = randomUUID();
      const slug = `${baseSlug}-${id.slice(0, 8)}`;
      const created = await tx.organization.create({
        data: {
          id,
          slug,
          name: input.organizationName,
          status: 'PENDING_ACTIVATION',
          businessEmail: input.businessEmail,
          businessPhone: input.businessPhone || null,
          country: input.country || null,
          address: input.address || null,
          onboardingKey: input.idempotencyKey,
        },
      });
      await tx.billingProfile.create({
        data: {
          organizationId: created.id,
          name: input.billingName,
          email: input.billingEmail,
          address: input.billingAddress,
        },
      });

      const rawToken = generateToken();
      const invitationId = randomUUID();
      const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
      await tx.invitation.create({
        data: {
          organizationId: created.id,
          id: invitationId,
          email: input.ownerEmail,
          firstName: input.ownerFirstName || null,
          lastName: input.ownerLastName || null,
          phone: input.ownerPhone || null,
          role: 'OWNER',
          tokenHash: hashToken(rawToken),
          invitedByUserId: input.actorUserId,
          expiresAt,
        },
      });
      if (owner) {
        await tx.user.update({
          where: { id: owner.id },
          data: {
            firstName: input.ownerFirstName || undefined,
            lastName: input.ownerLastName || undefined,
            phone: input.ownerPhone || undefined,
          },
        });
      }
      await writeMutationAudit(tx, {
        organizationId: created.id,
        actorUserId: input.actorUserId,
        action: 'platform.organization.onboarded',
        scope: 'PLATFORM',
        targetType: 'organization',
        targetId: created.id,
        before: null,
        change: { status: 'PENDING_ACTIVATION', ownerInvitation: true, currency: input.currency },
        after: { status: 'PENDING_ACTIVATION', walletBalanceMinor: '0' },
        reasonCode: 'manual_customer_onboarding',
        reasonSource: 'server',
      });
      await writeMutationAudit(tx, {
        organizationId: created.id,
        actorUserId: input.actorUserId,
        action: 'platform.organization.invitation_issued',
        scope: 'PLATFORM',
        targetType: 'invitation',
        targetId: invitationId,
        before: null,
        change: { role: 'OWNER' },
        after: { accepted: false, expiresAt: expiresAt.toISOString() },
        reasonCode: 'manual_customer_onboarding',
        reasonSource: 'server',
      });
      return {
        organizationId: created.id,
        organizationName: created.name,
        invitationId,
        ownerEmail: input.ownerEmail,
        rawToken,
        expiresAt,
      };
    });
  }

  async listInvitations(organizationId?: string): Promise<readonly OrganizationInvitationView[]> {
    const rows = await this.prisma.invitation.findMany({
      where: organizationId ? { organizationId } : undefined,
      orderBy: { createdAt: 'desc' },
      include: { organization: { select: { name: true } } },
    });
    const now = Date.now();
    return rows.map((row) => ({
      organizationId: row.organizationId,
      organizationName: row.organization.name,
      id: row.id,
      email: row.email,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
      status: row.revokedAt
        ? 'revoked'
        : row.acceptedAt
          ? 'accepted'
          : row.expiresAt.getTime() <= now
            ? 'expired'
            : 'pending',
    }));
  }

  async findOwnerCandidates(email: string): Promise<readonly OwnerCandidate[]> {
    const users = await this.prisma.user.findMany({
      where: { email },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        memberships: {
          select: { role: true, organization: { select: { name: true } } },
        },
      },
    });
    return users.map((user) => ({
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      organizations: user.memberships.map((membership) => ({
        name: membership.organization.name,
        role: membership.role,
      })),
    }));
  }

  async revokeInvitation(
    organizationId: string,
    invitationId: string,
    actorUserId: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.invitation.findFirst({
        where: { organizationId, id: invitationId, acceptedAt: null, revokedAt: null },
      });
      if (!row) return false;
      await tx.invitation.update({
        where: { organizationId_id: { organizationId, id: invitationId } },
        data: { revokedAt: new Date() },
      });
      await writeMutationAudit(tx, {
        organizationId,
        actorUserId,
        action: 'organization.invitation.revoked',
        scope: 'PLATFORM',
        targetType: 'invitation',
        targetId: invitationId,
        before: { revoked: false },
        change: { revoked: true },
        after: { revoked: true },
        reasonCode: 'platform_invitation_management',
        reasonSource: 'server',
      });
      return true;
    });
  }

  async resendInvitation(
    organizationId: string,
    invitationId: string,
    actorUserId: string,
  ): Promise<{
    readonly organizationName: string;
    readonly email: string;
    readonly rawToken: string;
    readonly expiresAt: Date;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.invitation.findFirst({
        where: { organizationId, id: invitationId, acceptedAt: null, revokedAt: null },
        include: { organization: { select: { name: true } } },
      });
      if (!old) throw new Error('invitation_not_outstanding');
      const rawToken = generateToken();
      const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
      await tx.invitation.update({
        where: { organizationId_id: { organizationId, id: invitationId } },
        data: { revokedAt: new Date() },
      });
      const replacementId = randomUUID();
      await tx.invitation.create({
        data: {
          organizationId,
          id: replacementId,
          email: old.email,
          firstName: old.firstName,
          lastName: old.lastName,
          phone: old.phone,
          role: old.role,
          tokenHash: hashToken(rawToken),
          invitedByUserId: actorUserId,
          expiresAt,
        },
      });
      await writeMutationAudit(tx, {
        organizationId,
        actorUserId,
        action: 'organization.invitation.resent',
        scope: 'PLATFORM',
        targetType: 'invitation',
        targetId: replacementId,
        before: { supersededInvitationId: invitationId },
        change: { resent: true },
        after: { expiresAt: expiresAt.toISOString() },
        reasonCode: 'platform_invitation_management',
        reasonSource: 'server',
      });
      return { organizationName: old.organization.name, email: old.email, rawToken, expiresAt };
    });
  }
}

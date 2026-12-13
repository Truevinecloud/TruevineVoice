import { Inject, Injectable } from '@nestjs/common';

import type { PlatformRole } from '@truevine/auth';
import { DATABASE_CLIENT } from '../tokens.js';
import { writeIdentityMutationAudit } from '../auth/sensitive-audit.js';
import type { SecurityDatabase } from '../auth/prisma-stores.js';
import type {
  GrantRoleResult,
  PlatformAdminAssignment,
  PlatformAdminReason,
  PlatformAdminStore,
  SetUserSuspendedResult,
  PlatformAdminInvitation,
  PlatformInvitationAcceptance,
} from './platform-admin.store.js';

@Injectable()
export class PrismaPlatformAdminStore implements PlatformAdminStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: SecurityDatabase) {}

  async listAssignments(): Promise<readonly PlatformAdminAssignment[]> {
    const rows = await this.prisma.platformRoleAssignment.findMany({
      include: { user: { select: { email: true, status: true } } },
      orderBy: { grantedAt: 'desc' },
    });
    return rows.map((row) => ({
      userId: row.userId,
      email: row.user.email,
      status: row.user.status as 'ACTIVE' | 'SUSPENDED',
      role: row.role as PlatformRole,
      grantedByUserId: row.grantedByUserId,
      grantedAt: row.grantedAt,
      revokedAt: row.revokedAt,
    }));
  }

  async findUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, status: true },
    });
    if (!user) return undefined;
    return { id: user.id, email: user.email, status: user.status as 'ACTIVE' | 'SUSPENDED' };
  }

  async searchEligibleUsers(query: string) {
    // The back-relation on User is named `platformRole` (schema.prisma), not
    // `platformRoleAssignment` (the PlatformRoleAssignment delegate). The
    // wrong name passed typecheck through the Pick<>-based client type but
    // threw a Prisma validation error at runtime, so every search returned
    // HTTP 500 in production (W6-05 D1). The DB-backed regression test in
    // sensitive-audit.e2e-spec.ts exercises this exact query.
    const rows = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        email: { contains: query, mode: 'insensitive' },
        platformRole: { is: null },
      },
      select: { id: true, email: true, status: true },
      orderBy: { email: 'asc' },
      take: 20,
    });
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      status: row.status as 'ACTIVE' | 'SUSPENDED',
      platformRole: null,
    }));
  }

  async grantRole(input: {
    readonly userId: string;
    readonly role: PlatformRole;
    readonly grantedByUserId: string;
    readonly reason: PlatformAdminReason;
  }): Promise<GrantRoleResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.platformRoleAssignment.findUnique({
        where: { userId: input.userId },
      });
      if (existing !== null && existing.revokedAt === null) {
        // A same-role grant is a duplicate, not a change: refuse it rather
        // than minting a second assignment record for no state change.
        if (existing.role === input.role) return 'already_assigned';
        // Overwriting the final active owner's role is removal by another
        // name. Revoke already refuses this; grant must refuse it too, or the
        // protection is only as strong as the least-guarded caller.
        if (existing.role === 'PLATFORM_OWNER') {
          const owners = await tx.platformRoleAssignment.count({
            where: { role: 'PLATFORM_OWNER', revokedAt: null, userId: { not: input.userId } },
          });
          if (owners === 0) return 'last_owner';
        }
      }
      const row = await tx.platformRoleAssignment.upsert({
        where: { userId: input.userId },
        update: {
          role: input.role,
          grantedByUserId: input.grantedByUserId,
          grantedAt: new Date(),
          revokedAt: null,
        },
        create: {
          userId: input.userId,
          role: input.role,
          grantedByUserId: input.grantedByUserId,
          revokedAt: null,
        },
        include: { user: { select: { email: true, status: true } } },
      });

      // The assignment and its evidence commit together. A platform role change
      // is exactly the "administrative rights change" whose audit record must
      // never be optional, and there is no tenant id to hang a security-trail
      // row on, so the identity trail carries it.
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.grantedByUserId,
        action: 'platform.admin.role_granted',
        targetType: 'platform_role',
        targetId: input.userId,
        before:
          existing !== null && existing.revokedAt === null ? { role: existing.role } : null,
        change: { operation: 'granted', role: input.role },
        after: { role: row.role },
        reasonCode: input.reason.reasonCode,
        justification: input.reason.justification ?? null,
        reasonSource: 'caller',
        legacy: { targetUserId: input.userId, role: input.role },
      });

      return {
        userId: row.userId,
        email: row.user.email,
        status: row.user.status as 'ACTIVE' | 'SUSPENDED',
        role: row.role as PlatformRole,
        grantedByUserId: row.grantedByUserId,
        grantedAt: row.grantedAt,
        revokedAt: row.revokedAt,
      };
    });
  }

  async revokeRole(
    userId: string,
    actorUserId: string,
    reason: PlatformAdminReason,
  ): Promise<'revoked' | 'not_found' | 'last_owner'> {
    return this.prisma.$transaction(async (tx) => {
      const assignment = await tx.platformRoleAssignment.findUnique({ where: { userId } });
      if (!assignment || assignment.revokedAt) return 'not_found';
      if (assignment.role === 'PLATFORM_OWNER') {
        const owners = await tx.platformRoleAssignment.count({
          where: { role: 'PLATFORM_OWNER', revokedAt: null, userId: { not: userId } },
        });
        if (owners === 0) return 'last_owner';
      }
      await tx.platformRoleAssignment.update({
        where: { userId },
        data: { revokedAt: new Date() },
      });
      await writeIdentityMutationAudit(tx, {
        actorUserId,
        action: 'platform.admin.role_revoked',
        targetType: 'platform_role',
        targetId: userId,
        before: { role: assignment.role },
        change: { operation: 'revoked', role: assignment.role },
        after: null,
        reasonCode: reason.reasonCode,
        justification: reason.justification ?? null,
        reasonSource: 'caller',
        legacy: { targetUserId: userId, role: assignment.role },
      });
      return 'revoked';
    });
  }

  /**
   * Disables or reactivates an administrator account by setting the user
   * status the session guard already enforces on every request, so a
   * suspension takes effect immediately and a reactivation restores the
   * still-unrevoked platform role assignment. The status change and its
   * identity-trail evidence commit in one transaction.
   */
  async setUserSuspended(input: {
    readonly userId: string;
    readonly actorUserId: string;
    readonly suspended: boolean;
    readonly reason: PlatformAdminReason;
  }): Promise<SetUserSuspendedResult> {
    if (input.suspended && input.userId === input.actorUserId) return 'self';
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        select: { status: true },
      });
      if (!user) return 'not_found';
      const isSuspended = user.status === 'SUSPENDED';
      if (isSuspended === input.suspended) {
        return input.suspended ? 'already_suspended' : 'already_active';
      }

      if (input.suspended) {
        const assignment = await tx.platformRoleAssignment.findUnique({
          where: { userId: input.userId },
        });
        if (assignment && assignment.revokedAt === null && assignment.role === 'PLATFORM_OWNER') {
          // Count only owners who could actually sign in: disabling the last
          // active owner would strand the platform with no way back in.
          const owners = await tx.platformRoleAssignment.count({
            where: {
              role: 'PLATFORM_OWNER',
              revokedAt: null,
              userId: { not: input.userId },
              user: { status: 'ACTIVE' },
            },
          });
          if (owners === 0) return 'last_owner';
        }
      }

      const beforeStatus = isSuspended ? 'SUSPENDED' : 'ACTIVE';
      const afterStatus = input.suspended ? 'SUSPENDED' : 'ACTIVE';
      await tx.user.update({
        where: { id: input.userId },
        data: {
          status: afterStatus,
          // A suspended account's lock state is meaningless; clearing it means
          // a reactivation is not blocked by a stale lockout.
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.actorUserId,
        action: input.suspended
          ? 'platform.admin.user_suspended'
          : 'platform.admin.user_reactivated',
        targetType: 'user',
        targetId: input.userId,
        before: { status: beforeStatus },
        change: { status: afterStatus },
        after: { status: afterStatus },
        reasonCode: input.reason.reasonCode,
        justification: input.reason.justification ?? null,
        reasonSource: 'caller',
      });
      return input.suspended ? 'suspended' : 'reactivated';
    });
  }

  async countActiveOwners(excludingUserId?: string): Promise<number> {
    return this.prisma.platformRoleAssignment.count({
      where: {
        role: 'PLATFORM_OWNER',
        revokedAt: null,
        ...(excludingUserId ? { userId: { not: excludingUserId } } : {}),
      },
    });
  }

  private invitationView(row: {
    id: string;
    email: string;
    role: PlatformRole;
    createdAt: Date;
    expiresAt: Date;
    acceptedAt: Date | null;
    revokedAt: Date | null;
    supersededAt: Date | null;
    deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
    deliveryFailureCode: string | null;
    lastSentAt: Date | null;
  }): PlatformAdminInvitation {
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      acceptedAt: row.acceptedAt,
      revokedAt: row.revokedAt,
      supersededAt: row.supersededAt,
      deliveryStatus: row.deliveryStatus,
      deliveryFailureCode: row.deliveryFailureCode,
      lastSentAt: row.lastSentAt,
    };
  }

  async listInvitations(): Promise<readonly PlatformAdminInvitation[]> {
    const rows = await this.prisma.platformAdminInvitation.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => this.invitationView(row));
  }

  async createInvitation(input: {
    readonly actorUserId: string;
    readonly email: string;
    readonly role: PlatformRole;
    readonly tokenHash: string;
    readonly expiresAt: Date;
  }): Promise<PlatformAdminInvitation> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { email: input.email },
        select: { platformRole: { select: { revokedAt: true } } },
      });
      if (existing?.platformRole?.revokedAt === null) throw new Error('administrator_already_exists');

      await tx.platformAdminInvitation.updateMany({
        where: {
          email: input.email,
          acceptedAt: null,
          revokedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: new Date() },
      });
      const row = await tx.platformAdminInvitation.create({
        data: {
          email: input.email,
          role: input.role,
          tokenHash: input.tokenHash,
          invitedByUserId: input.actorUserId,
          expiresAt: input.expiresAt,
        },
      });
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.actorUserId,
        action: 'platform.admin.invitation_created',
        targetType: 'platform_admin_invitation',
        targetId: row.id,
        before: null,
        change: { role: input.role },
        after: { email: input.email, expiresAt: input.expiresAt.toISOString() },
        reasonCode: 'platform_admin_invitation',
        reasonSource: 'caller',
      });
      return this.invitationView(row);
    });
  }

  async findInvitationByTokenHash(tokenHash: string) {
    const row = await this.prisma.platformAdminInvitation.findUnique({ where: { tokenHash } });
    return row ? this.invitationView(row) : undefined;
  }

  async markInvitationDelivery(input: {
    readonly invitationId: string;
    readonly delivered: boolean;
    readonly failureCode?: string;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const row = await tx.platformAdminInvitation.update({
        where: { id: input.invitationId },
        data: input.delivered
          ? { deliveryStatus: 'SENT', deliveryFailureCode: null, lastSentAt: now }
          : { deliveryStatus: 'FAILED', deliveryFailureCode: input.failureCode ?? 'PROVIDER_ERROR', lastSentAt: now },
      });
      await writeIdentityMutationAudit(tx, {
        actorUserId: row.invitedByUserId,
        action: input.delivered
          ? 'platform.admin.invitation_sent'
          : 'platform.admin.invitation_delivery_failed',
        targetType: 'platform_admin_invitation',
        targetId: row.id,
        before: null,
        change: input.delivered ? { deliveryStatus: 'SENT' } : { deliveryStatus: 'FAILED' },
        after: input.delivered
          ? { deliveryStatus: 'SENT' }
          : { deliveryStatus: 'FAILED', failureCode: input.failureCode ?? 'PROVIDER_ERROR' },
        reasonCode: 'platform_admin_invitation_delivery',
        reasonSource: 'server',
      });
    });
  }

  async revokeInvitation(invitationId: string, actorUserId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.platformAdminInvitation.updateMany({
        where: { id: invitationId, acceptedAt: null, revokedAt: null, supersededAt: null },
        data: { revokedAt: new Date() },
      });
      if (result.count !== 1) return false;
      await writeIdentityMutationAudit(tx, {
        actorUserId,
        action: 'platform.admin.invitation_revoked',
        targetType: 'platform_admin_invitation',
        targetId: invitationId,
        before: { active: true },
        change: { revoked: true },
        after: { active: false },
        reasonCode: 'platform_admin_invitation',
        reasonSource: 'caller',
      });
      return true;
    });
  }

  async acceptInvitation(input: {
    readonly tokenHash: string;
    readonly now: Date;
    readonly existingUserId?: string;
    readonly newUser?: { readonly id: string; readonly passwordHash: string };
  }): Promise<PlatformInvitationAcceptance> {
    return this.prisma.$transaction(async (tx) => {
      const invitation = await tx.platformAdminInvitation.findUnique({
        where: { tokenHash: input.tokenHash },
      });
      if (
        !invitation ||
        invitation.acceptedAt ||
        invitation.revokedAt ||
        invitation.supersededAt ||
        invitation.expiresAt <= input.now
      )
        return { ok: false as const, reason: 'invalid' as const };

      await tx.$queryRaw`SELECT id FROM platform_admin_invitations WHERE id = ${invitation.id}::uuid FOR UPDATE`;
      const current = await tx.platformAdminInvitation.findUnique({ where: { id: invitation.id } });
      if (
        !current ||
        current.acceptedAt ||
        current.revokedAt ||
        current.supersededAt ||
        current.expiresAt <= input.now
      )
        return { ok: false as const, reason: 'invalid' as const };

      let userId = input.existingUserId;
      if (userId) {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { email: true, status: true, emailVerified: true, platformRole: true },
        });
        if (
          !user ||
          user.email.toLowerCase() !== current.email.toLowerCase() ||
          user.status !== 'ACTIVE' ||
          !user.emailVerified ||
          (user.platformRole && user.platformRole.revokedAt === null)
        )
          return { ok: false as const, reason: 'account_exists' as const };
      } else {
        const existing = await tx.user.findUnique({ where: { email: current.email } });
        if (existing) return { ok: false as const, reason: 'account_exists' as const };
        if (!input.newUser) return { ok: false as const, reason: 'invalid' as const };
        userId = input.newUser.id;
        await tx.user.create({
          data: {
            id: input.newUser.id,
            email: current.email,
            passwordHash: input.newUser.passwordHash,
            emailVerified: true,
          },
        });
      }

      await tx.platformRoleAssignment.upsert({
        where: { userId },
        update: {
          role: current.role,
          grantedByUserId: current.invitedByUserId,
          grantedAt: input.now,
          revokedAt: null,
        },
        create: {
          userId,
          role: current.role,
          grantedByUserId: current.invitedByUserId,
        },
      });
      await tx.platformAdminInvitation.update({
        where: { id: current.id },
        data: { acceptedAt: input.now, acceptedByUserId: userId },
      });
      await writeIdentityMutationAudit(tx, {
        actorUserId: userId,
        action: 'platform.admin.invitation_accepted',
        targetType: 'platform_admin_invitation',
        targetId: current.id,
        before: { accepted: false },
        change: { role: current.role },
        after: { accepted: true, userId },
        reasonCode: 'platform_admin_invitation_acceptance',
        reasonSource: 'server',
      });
      return { ok: true as const, userId };
    });
  }
}

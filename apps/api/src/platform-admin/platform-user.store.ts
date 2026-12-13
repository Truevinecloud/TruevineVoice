import { Inject, Injectable } from '@nestjs/common';
import { generateToken, hashToken, INVITATION_TTL_MS, PASSWORD_RESET_TTL_MS } from '@truevine/auth';
import type { MembershipRole } from '@truevine/auth';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import { writeIdentityMutationAudit, writeMutationAudit } from '../auth/sensitive-audit.js';
import type { SecurityDatabase } from '../auth/prisma-stores.js';
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1_000;

export interface PlatformCustomerUser {
  readonly id: string;
  readonly email: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly emailVerified: boolean;
  readonly status: 'ACTIVE' | 'SUSPENDED';
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly platformRole: string | null;
  readonly memberships: readonly {
    readonly organizationId: string;
    readonly organizationName: string;
    readonly role: MembershipRole;
    readonly customRoles: readonly string[];
  }[];
}

export interface PlatformCustomerUserStore {
  listOrganizations(query?: string): Promise<readonly { readonly id: string; readonly name: string }[]>;
  listUsers(query?: string, status?: 'ACTIVE' | 'SUSPENDED'): Promise<readonly PlatformCustomerUser[]>;
  findUser(userId: string): Promise<PlatformCustomerUser | undefined>;
  updateProfile(input: {
    readonly actorUserId: string;
    readonly userId: string;
    readonly firstName?: string | null;
    readonly lastName?: string | null;
    readonly phone?: string | null;
    readonly reasonCode: string;
  readonly justification?: string | null;
  }): Promise<void>;
  setSuspended(input: {
    readonly actorUserId: string;
    readonly userId: string;
    readonly suspended: boolean;
    readonly reasonCode: string;
    readonly justification?: string | null;
  }): Promise<'changed' | 'already' | 'last_owner' | 'not_found'>;
  revokeSessions(input: {
    readonly actorUserId: string;
    readonly userId: string;
    readonly reasonCode: string;
    readonly justification?: string | null;
  }): Promise<number>;
  changeMembershipRole(input: {
    readonly actorUserId: string;
    readonly organizationId: string;
    readonly userId: string;
    readonly role: MembershipRole;
    readonly reasonCode: string;
    readonly justification?: string | null;
  }): Promise<'changed' | 'not_found' | 'last_owner'>;
  removeMembership(input: {
    readonly actorUserId: string;
    readonly organizationId: string;
    readonly userId: string;
    readonly reasonCode: string;
    readonly justification?: string | null;
  }): Promise<'removed' | 'not_found' | 'last_owner'>;
  issueInvitation(input: {
    readonly actorUserId: string;
    readonly organizationId: string;
    readonly email: string;
    readonly role: MembershipRole;
  }): Promise<{
    readonly organizationName: string;
    readonly email: string;
    readonly role: MembershipRole;
    readonly rawToken: string;
    readonly expiresAt: Date;
  }>;
  issuePasswordReset(input: {
    readonly actorUserId: string;
    readonly userId: string;
  }): Promise<{ readonly email: string; readonly rawToken: string } | undefined>;
  issueVerification(input: {
    readonly actorUserId: string;
    readonly userId: string;
  }): Promise<{ readonly email: string; readonly rawToken: string } | undefined>;
}

type UserClient = Pick<
  PrismaClient,
  | 'user'
  | 'membership'
  | 'session'
  | 'platformRoleAssignment'
  | 'customRole'
  | 'roleAssignment'
  | 'invitation'
  | 'passwordResetToken'
  | 'emailVerificationToken'
  | 'organization'
  | 'identityAuditEvent'
  | 'securityAuditEvent'
> & {
  $transaction<T>(work: (tx: UserClient) => Promise<T>): Promise<T>;
  $queryRaw: SecurityDatabase['$queryRaw'];
};

function userSelect() {
  return {
    id: true,
    email: true,
    firstName: true,
    lastName: true,
    emailVerified: true,
    status: true,
    createdAt: true,
    sessions: { select: { lastUsedAt: true, revokedAt: true, expiresAt: true } },
    platformRole: { select: { role: true, revokedAt: true } },
    memberships: {
      select: {
        organizationId: true,
        role: true,
        organization: { select: { name: true } },
        roleAssignments: { select: { role: { select: { name: true, archivedAt: true } } } },
      },
    },
  } as const;
}

@Injectable()
export class PrismaPlatformCustomerUserStore implements PlatformCustomerUserStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: UserClient) {}

  async listUsers(query?: string, status?: 'ACTIVE' | 'SUSPENDED') {
    const rows = await this.prisma.user.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(query ? { OR: [{ email: { contains: query, mode: 'insensitive' } }, { firstName: { contains: query, mode: 'insensitive' } }, { lastName: { contains: query, mode: 'insensitive' } }] } : {}),
      },
      select: userSelect(),
      orderBy: { email: 'asc' },
      take: 100,
    });
    return rows.map((row) => this.toView(row));
  }

  async listOrganizations(query?: string) {
    const rows = await this.prisma.organization.findMany({
      where: query ? { name: { contains: query, mode: 'insensitive' } } : undefined,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 100,
    });
    return rows;
  }

  async findUser(userId: string) {
    const row = await this.prisma.user.findUnique({ where: { id: userId }, select: userSelect() });
    return row ? this.toView(row) : undefined;
  }

  async updateProfile(input: {
    readonly actorUserId: string;
    readonly userId: string;
    readonly firstName?: string | null;
    readonly lastName?: string | null;
    readonly phone?: string | null;
    readonly reasonCode: string;
    readonly justification?: string | null;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUnique({ where: { id: input.userId }, select: { firstName: true, lastName: true, phone: true } });
      if (!before) return;
      const after = await tx.user.update({
        where: { id: input.userId },
        data: {
          ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
          ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
        },
        select: { firstName: true, lastName: true, phone: true },
      });
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.actorUserId,
        action: 'platform.user.profile_updated',
        targetType: 'user',
        targetId: input.userId,
        before,
        change: { profile: true },
        after,
        reasonCode: input.reasonCode,
        justification: input.justification,
      });
    });
  }

  async setSuspended(input: {
    readonly actorUserId: string;
    readonly userId: string;
    readonly suspended: boolean;
    readonly reasonCode: string;
    readonly justification: string;
  }) {
    if (input.actorUserId === input.userId && input.suspended) return 'last_owner' as const;
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { status: true } });
      if (!user) return 'not_found' as const;
      const next = input.suspended ? 'SUSPENDED' : 'ACTIVE';
      if (user.status === next) return 'already' as const;
      if (input.suspended) {
        const owner = await tx.platformRoleAssignment.findUnique({ where: { userId: input.userId }, select: { role: true, revokedAt: true } });
        if (owner?.role === 'PLATFORM_OWNER' && owner.revokedAt === null) {
          const others = await tx.platformRoleAssignment.count({
            where: { role: 'PLATFORM_OWNER', revokedAt: null, userId: { not: input.userId }, user: { status: 'ACTIVE' } },
          });
          if (others === 0) return 'last_owner' as const;
        }
      }
      await tx.user.update({ where: { id: input.userId }, data: { status: next, failedLoginCount: 0, lockedUntil: null } });
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.actorUserId,
        action: input.suspended ? 'platform.user.suspended' : 'platform.user.reactivated',
        targetType: 'user',
        targetId: input.userId,
        before: { status: user.status },
        change: { status: next },
        after: { status: next },
        reasonCode: input.reasonCode,
        justification: input.justification,
      });
      return 'changed' as const;
    });
  }

  async revokeSessions(input: { readonly actorUserId: string; readonly userId: string; readonly reasonCode: string; readonly justification: string }) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const result = await tx.session.updateMany({ where: { userId: input.userId, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now, revokedReason: 'platform_admin_revoked' } });
      if (result.count > 0) {
        await writeIdentityMutationAudit(tx, {
          actorUserId: input.actorUserId,
          action: 'platform.user.sessions_revoked',
          targetType: 'user',
          targetId: input.userId,
          before: { activeSessions: result.count },
          change: { revoked: result.count },
          after: { activeSessions: 0 },
          reasonCode: input.reasonCode,
          justification: input.justification,
        });
      }
      return result.count;
    });
  }

  async changeMembershipRole(input: { readonly actorUserId: string; readonly organizationId: string; readonly userId: string; readonly role: MembershipRole; readonly reasonCode: string; readonly justification: string }) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${input.organizationId}::uuid FOR UPDATE`;
      const current = await tx.membership.findUnique({ where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } } });
      if (!current) return 'not_found' as const;
      if (current.role === 'OWNER') return 'last_owner' as const;
      await tx.membership.update({ where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } }, data: { role: input.role } });
      await writeMutationAudit(tx, {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action: 'platform.user.membership_role_changed',
        scope: 'PLATFORM',
        targetType: 'membership',
        targetId: input.userId,
        before: { role: current.role },
        change: { role: input.role },
        after: { role: input.role },
        reasonCode: input.reasonCode,
        justification: input.justification,
      });
      return 'changed' as const;
    });
  }

  async removeMembership(input: { readonly actorUserId: string; readonly organizationId: string; readonly userId: string; readonly reasonCode: string; readonly justification: string }) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${input.organizationId}::uuid FOR UPDATE`;
      const current = await tx.membership.findUnique({ where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } } });
      if (!current) return 'not_found' as const;
      if (current.role === 'OWNER') {
        const owners = await tx.membership.count({ where: { organizationId: input.organizationId, role: 'OWNER' } });
        if (owners <= 1) return 'last_owner' as const;
      }
      await tx.membership.delete({ where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } } });
      await writeMutationAudit(tx, {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action: 'platform.user.membership_removed',
        scope: 'PLATFORM',
        targetType: 'membership',
        targetId: input.userId,
        before: { role: current.role },
        change: { removed: true },
        after: null,
        reasonCode: input.reasonCode,
        justification: input.justification,
      });
      return 'removed' as const;
    });
  }

  async issueInvitation(input: { readonly actorUserId: string; readonly organizationId: string; readonly email: string; readonly role: MembershipRole }) {
    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.findUnique({ where: { id: input.organizationId }, select: { name: true } });
      if (!organization) throw new Error('organization_not_found');
      const rawToken = generateToken();
      const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
      const invitation = await tx.invitation.create({
        data: {
          organizationId: input.organizationId,
          email: input.email,
          role: input.role,
          tokenHash: hashToken(rawToken),
          invitedByUserId: input.actorUserId,
          expiresAt,
        },
      });
      await writeMutationAudit(tx, {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action: 'platform.user.invited',
        scope: 'PLATFORM',
        targetType: 'invitation',
        targetId: invitation.id,
        before: null,
        change: { role: input.role },
        after: { expiresAt: expiresAt.toISOString() },
        reasonCode: 'platform_user_invitation',
        reasonSource: 'server',
      });
      return { organizationName: organization.name, email: input.email, role: input.role, rawToken, expiresAt };
    });
  }

  async issuePasswordReset(input: { readonly actorUserId: string; readonly userId: string }) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { email: true, status: true } });
      if (!user || user.status !== 'ACTIVE') return undefined;
      await tx.passwordResetToken.updateMany({ where: { userId: input.userId, usedAt: null }, data: { usedAt: new Date() } });
      const rawToken = generateToken();
      await tx.passwordResetToken.create({ data: { userId: input.userId, tokenHash: hashToken(rawToken), expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS) } });
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.actorUserId,
        action: 'platform.user.password_reset_requested',
        targetType: 'user',
        targetId: input.userId,
        before: null,
        change: { requested: true },
        after: { expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString() },
        reasonCode: 'platform_password_reset',
        reasonSource: 'server',
      });
      return { email: user.email, rawToken };
    });
  }

  async issueVerification(input: { readonly actorUserId: string; readonly userId: string }) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: input.userId }, select: { email: true, emailVerified: true } });
      if (!user || user.emailVerified) return undefined;
      await tx.emailVerificationToken.updateMany({ where: { userId: input.userId, usedAt: null }, data: { usedAt: new Date() } });
      const rawToken = generateToken();
      await tx.emailVerificationToken.create({ data: { userId: input.userId, tokenHash: hashToken(rawToken), expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS) } });
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.actorUserId,
        action: 'platform.user.verification_resent',
        targetType: 'user',
        targetId: input.userId,
        before: { emailVerified: false },
        change: { verificationIssued: true },
        after: { emailVerified: false },
        reasonCode: 'platform_verification_resend',
        reasonSource: 'server',
      });
      return { email: user.email, rawToken };
    });
  }

  private toView(row: {
    readonly id: string;
    readonly email: string;
    readonly firstName: string | null;
    readonly lastName: string | null;
    readonly emailVerified: boolean;
    readonly status: 'ACTIVE' | 'SUSPENDED';
    readonly createdAt: Date;
    readonly sessions: readonly {
      readonly lastUsedAt: Date | null;
      readonly revokedAt: Date | null;
      readonly expiresAt: Date;
    }[];
    readonly platformRole: { readonly role: string; readonly revokedAt: Date | null } | null;
    readonly memberships: readonly {
      readonly organizationId: string;
      readonly role: MembershipRole;
      readonly organization: { readonly name: string };
      readonly roleAssignments: readonly {
        readonly role: { readonly name: string; readonly archivedAt: Date | null };
      }[];
    }[];
  }): PlatformCustomerUser {
    return {
      id: row.id,
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      emailVerified: row.emailVerified,
      status: row.status,
      createdAt: row.createdAt,
      lastUsedAt: row.sessions.reduce((latest: Date | null, session: { lastUsedAt: Date | null; revokedAt: Date | null; expiresAt: Date }) => session.revokedAt === null && session.expiresAt > new Date() && session.lastUsedAt && (!latest || session.lastUsedAt > latest) ? session.lastUsedAt : latest, null),
      platformRole: row.platformRole?.revokedAt === null ? row.platformRole.role : null,
      memberships: row.memberships.map((membership) => ({
        organizationId: membership.organizationId,
        organizationName: membership.organization.name,
        role: membership.role,
        customRoles: membership.roleAssignments
          .filter((assignment) => assignment.role.archivedAt === null)
          .map((assignment) => assignment.role.name),
      })),
    };
  }
}

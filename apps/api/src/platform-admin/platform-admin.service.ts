import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  assertKnownAuditAction,
  auditReason,
  isSafeAuditMetadata,
  PLATFORM_ROLE_PERMISSIONS,
  type PlatformRole,
  PLATFORM_ROLES,
  ORGANIZATION_ROLE_PERMISSIONS,
  ORGANIZATION_ROLES,
  ORGANIZATION_PERMISSIONS,
  PLATFORM_PERMISSIONS,
  generateToken,
  hashToken,
} from '@truevine/auth';

import { AUDIT_STORE } from '../auth/tokens.js';
import type { AuditStore } from '../auth/auth.store.js';
import { PLATFORM_ADMIN_STORE } from './tokens.js';
import type { PlatformAdminReason, PlatformAdminStore } from './platform-admin.store.js';
import type { PlatformCustomerUserStore } from './platform-user.store.js';
import { PLATFORM_CUSTOMER_USER_STORE } from './tokens.js';
import { EMAIL_SENDER, WEB_PUBLIC_URL } from '../auth/tokens.js';
import type { EmailSender } from '@truevine/messaging';
import {
  emailVerificationMessage,
  invitationMessage,
  passwordResetMessage,
  platformAdminInvitationMessage,
  type EmailTransportError,
} from '@truevine/messaging';
import { hashPassword } from '@truevine/auth/passwords';

const PLATFORM_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(code: string, message: string): never {
  throw new BadRequestException({ error: { code, message } });
}

@Injectable()
export class PlatformAdminService {
  constructor(
    @Inject(PLATFORM_ADMIN_STORE) private readonly store: PlatformAdminStore,
    @Inject(AUDIT_STORE) private readonly audit: AuditStore,
    @Optional() @Inject(PLATFORM_CUSTOMER_USER_STORE) private readonly customerUsers?: PlatformCustomerUserStore,
    @Optional() @Inject(EMAIL_SENDER) private readonly emailSender?: EmailSender,
    @Optional() @Inject(WEB_PUBLIC_URL) private readonly webPublicUrl?: string,
  ) {}

  async listCustomerUsers(query: unknown, status: unknown) {
    const normalizedQuery = query === undefined ? undefined : this.query(query);
    const normalizedStatus =
      status === undefined || status === '' ? undefined : status === 'ACTIVE' || status === 'SUSPENDED' ? status : invalid('invalid_status', 'Status must be ACTIVE or SUSPENDED.');
    const rows = await this.customerUserStore.listUsers(normalizedQuery, normalizedStatus);
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      emailVerified: row.emailVerified,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      platformRole: row.platformRole,
      memberships: row.memberships,
    }));
  }

  async listCustomerOrganizations(query: unknown) {
    const normalized = query === undefined || query === '' ? undefined : this.query(query);
    return this.customerUserStore.listOrganizations(normalized);
  }

  async customerUser(userId: string) {
    const user = await this.customerUserStore.findUser(this.uuid(userId, 'user'));
    if (!user) throw new NotFoundException();
    return {
      ...user,
      createdAt: user.createdAt.toISOString(),
      lastUsedAt: user.lastUsedAt?.toISOString() ?? null,
    };
  }

  async updateCustomerUser(actorUserId: string, userId: string, body: Record<string, unknown>) {
    const id = this.uuid(userId, 'user');
    const reason = this.requireReason(body.reason);
    await this.customerUserStore.updateProfile({
      actorUserId,
      userId: id,
      ...(body.firstName === undefined ? {} : { firstName: this.optionalText(body.firstName, 'firstName', 100) }),
      ...(body.lastName === undefined ? {} : { lastName: this.optionalText(body.lastName, 'lastName', 100) }),
      ...(body.phone === undefined ? {} : { phone: this.optionalText(body.phone, 'phone', 32) }),
      ...reason,
    });
    return this.customerUser(id);
  }

  async setCustomerUserSuspended(actorUserId: string, userId: string, suspended: boolean, rawReason: unknown) {
    const result = await this.customerUserStore.setSuspended({
      actorUserId,
      userId: this.uuid(userId, 'user'),
      suspended,
      ...this.requireReason(rawReason),
    });
    if (result === 'not_found') throw new NotFoundException();
    if (result === 'last_owner') throw new ConflictException({ error: { code: 'last_platform_owner', message: 'The last active platform owner cannot be disabled.' } });
    return { status: suspended ? 'SUSPENDED' : 'ACTIVE', changed: result === 'changed' };
  }

  async revokeCustomerSessions(actorUserId: string, userId: string, rawReason: unknown) {
    const count = await this.customerUserStore.revokeSessions({
      actorUserId,
      userId: this.uuid(userId, 'user'),
      ...this.requireReason(rawReason),
    });
    return { revoked: count };
  }

  async updateAdministrator(actorUserId: string, userId: string, body: Record<string, unknown>) {
    const id = this.uuid(userId, 'user');
    const administrator = await this.customerUserStore.findUser(id);
    if (!administrator?.platformRole) throw new NotFoundException();
    await this.customerUserStore.updateProfile({
      actorUserId,
      userId: id,
      ...(body.firstName === undefined ? {} : { firstName: this.optionalText(body.firstName, 'firstName', 100) }),
      ...(body.lastName === undefined ? {} : { lastName: this.optionalText(body.lastName, 'lastName', 100) }),
      ...(body.phone === undefined ? {} : { phone: this.optionalText(body.phone, 'phone', 32) }),
      ...this.requireReason(body.reason),
    });
    return this.customerUser(id);
  }

  async revokeAdministratorSessions(actorUserId: string, userId: string, rawReason: unknown) {
    const id = this.uuid(userId, 'user');
    const administrator = await this.customerUserStore.findUser(id);
    if (!administrator?.platformRole) throw new NotFoundException();
    return this.revokeCustomerSessions(actorUserId, id, rawReason);
  }

  async changeCustomerMembership(actorUserId: string, organizationId: string, userId: string, role: unknown, rawReason: unknown) {
    if (typeof role !== 'string' || !['ADMIN', 'CAMPAIGN_MANAGER', 'BILLING', 'VIEWER'].includes(role))
      invalid('invalid_role', 'Choose a non-owner organization role.');
    const result = await this.customerUserStore.changeMembershipRole({
      actorUserId,
      organizationId: this.uuid(organizationId, 'organization'),
      userId: this.uuid(userId, 'user'),
      role: role as never,
      ...this.requireReason(rawReason),
    });
    if (result === 'not_found') throw new NotFoundException();
    if (result === 'last_owner') throw new ConflictException({ error: { code: 'last_owner', message: 'Organization ownership must be transferred before changing this membership.' } });
    return { ok: true as const };
  }

  async removeCustomerMembership(actorUserId: string, organizationId: string, userId: string, rawReason: unknown) {
    const result = await this.customerUserStore.removeMembership({
      actorUserId,
      organizationId: this.uuid(organizationId, 'organization'),
      userId: this.uuid(userId, 'user'),
      ...this.requireReason(rawReason),
    });
    if (result === 'not_found') throw new NotFoundException();
    if (result === 'last_owner') throw new ConflictException({ error: { code: 'last_owner', message: 'The last organization owner cannot be removed.' } });
    return { ok: true as const };
  }

  async inviteCustomerUser(actorUserId: string, body: Record<string, unknown>) {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) invalid('invalid_email', 'A valid email is required.');
    const role = body.role;
    if (typeof role !== 'string' || !['ADMIN', 'CAMPAIGN_MANAGER', 'BILLING', 'VIEWER'].includes(role))
      invalid('invalid_role', 'Choose a non-owner organization role.');
    const result = await this.customerUserStore.issueInvitation({
      actorUserId,
      organizationId: this.uuid(typeof body.organizationId === 'string' ? body.organizationId : '', 'organization'),
      email,
      role: role as never,
    });
    try {
      await this.emailSenderRequired.send(invitationMessage({
        to: result.email,
        organizationName: result.organizationName,
        role: result.role.replace(/_/g, ' ').toLowerCase(),
        expiresInDays: 7,
        acceptUrl: `${this.webPublicUrlRequired.replace(/\/$/, '')}/accept-invite?token=${encodeURIComponent(result.rawToken)}`,
      }));
    } catch { /* invitation remains durable and resendable */ }
    return { invitationStatus: 'sent' as const, expiresAt: result.expiresAt.toISOString() };
  }

  async listPlatformInvitations() {
    const rows = await this.store.listInvitations();
    const now = Date.now();
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      status:
        row.acceptedAt ? 'ACCEPTED' :
        row.revokedAt ? 'REVOKED' :
        row.supersededAt ? 'SUPERSEDED' :
        row.expiresAt.getTime() <= now ? 'EXPIRED' :
        row.deliveryStatus === 'FAILED' ? 'DELIVERY_FAILED' :
        row.deliveryStatus,
      deliveryStatus: row.deliveryStatus,
      deliveryFailureCode: row.deliveryFailureCode,
      lastSentAt: row.lastSentAt?.toISOString() ?? null,
    }));
  }

  async invitePlatformAdministrator(actorUserId: string, body: Record<string, unknown>) {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      invalid('invalid_email', 'A valid email is required.');
    const role = body.role;
    if (typeof role !== 'string' || !PLATFORM_ROLES.includes(role as PlatformRole))
      invalid('invalid_role', 'Choose an approved platform administrator role.');
    const rawToken = generateToken();
    let invitation: Awaited<ReturnType<PlatformAdminStore['createInvitation']>>;
    try {
      invitation = await this.store.createInvitation({
        actorUserId,
        email,
        role: role as PlatformRole,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + PLATFORM_INVITATION_TTL_MS),
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'administrator_already_exists') {
        throw new ConflictException({
          error: { code: 'administrator_already_exists', message: 'An active platform administrator already uses this email.' },
        });
      }
      throw error;
    }
    await this.sendPlatformInvitation(invitation.id, invitation.email, invitation.role, rawToken);
    return { id: invitation.id, status: 'PENDING', expiresAt: invitation.expiresAt.toISOString() };
  }

  async resendPlatformInvitation(actorUserId: string, invitationId: string) {
    const current = (await this.store.listInvitations()).find((row) => row.id === this.uuid(invitationId, 'invitation'));
    if (!current || current.acceptedAt || current.revokedAt || current.supersededAt)
      throw new NotFoundException();
    const rawToken = generateToken();
    let replacement: Awaited<ReturnType<PlatformAdminStore['createInvitation']>>;
    try {
      replacement = await this.store.createInvitation({
        actorUserId,
        email: current.email,
        role: current.role,
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + PLATFORM_INVITATION_TTL_MS),
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'administrator_already_exists') {
        throw new ConflictException({
          error: { code: 'administrator_already_exists', message: 'An active platform administrator already uses this email.' },
        });
      }
      throw error;
    }
    await this.sendPlatformInvitation(replacement.id, replacement.email, replacement.role, rawToken);
    return { id: replacement.id, status: 'PENDING', expiresAt: replacement.expiresAt.toISOString() };
  }

  async revokePlatformInvitation(actorUserId: string, invitationId: string, rawReason: unknown) {
    const reason = this.requireReason(rawReason);
    const revoked = await this.store.revokeInvitation(this.uuid(invitationId, 'invitation'), actorUserId);
    if (!revoked) throw new NotFoundException();
    return { revoked: true, reasonCode: reason.reasonCode };
  }

  async acceptPlatformInvitation(token: string, password: string, existingUserId?: string) {
    if (typeof token !== 'string' || token.length < 20) invalid('invalid_invitation', 'This invitation is invalid or expired.');
    if (!existingUserId && typeof password !== 'string') invalid('invalid_password', 'A password is required.');
    const newUser = existingUserId
      ? undefined
      : { id: randomUUID(), passwordHash: await hashPassword(password) };
    const result = await this.store.acceptInvitation({
      tokenHash: hashToken(token),
      now: new Date(),
      existingUserId,
      newUser,
    });
    if (!result.ok) {
      if (result.reason === 'account_exists') invalid('account_exists', 'Sign in with the invited email before accepting this invitation.');
      invalid('invalid_invitation', 'This invitation is invalid or expired.');
    }
    return { ok: true as const, userId: result.userId };
  }

  private async sendPlatformInvitation(id: string, email: string, role: PlatformRole, rawToken: string) {
    try {
      const receipt = await this.emailSenderRequired.send(platformAdminInvitationMessage({
        to: email,
        role: role.replace(/_/g, ' ').toLowerCase(),
        expiresInDays: 7,
        acceptUrl: `${this.webPublicUrlRequired.replace(/\/$/, '')}/accept-platform-invite?token=${encodeURIComponent(rawToken)}`,
      }));
      await this.store.markInvitationDelivery({ invitationId: id, delivered: receipt.delivered });
    } catch (error) {
      const failureCode = (error as Partial<EmailTransportError>).code ?? 'PROVIDER_ERROR';
      await this.store.markInvitationDelivery({ invitationId: id, delivered: false, failureCode });
    }
  }

  async resetCustomerPassword(actorUserId: string, userId: string) {
    const result = await this.customerUserStore.issuePasswordReset({ actorUserId, userId: this.uuid(userId, 'user') });
    if (!result) throw new NotFoundException();
    await this.emailSenderRequired.send(passwordResetMessage({
      to: result.email,
      resetUrl: `${this.webPublicUrlRequired.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(result.rawToken)}`,
      expiresInMinutes: 60,
    })).catch(() => undefined);
    return { accepted: true as const };
  }

  async resendCustomerVerification(actorUserId: string, userId: string) {
    const result = await this.customerUserStore.issueVerification({ actorUserId, userId: this.uuid(userId, 'user') });
    if (!result) throw new NotFoundException();
    await this.emailSenderRequired.send(emailVerificationMessage({
      to: result.email,
      verificationUrl: `${this.webPublicUrlRequired.replace(/\/$/, '')}/verify-email?token=${encodeURIComponent(result.rawToken)}`,
      expiresInHours: 24,
    })).catch(() => undefined);
    return { accepted: true as const };
  }

  roleCatalog() {
    return {
      platform: PLATFORM_ROLES.map((role) => ({
        id: role,
        name: role,
        description: role === 'PLATFORM_OWNER' ? 'Full platform administration.' : 'Delegated platform role.',
        permissions: [...PLATFORM_ROLE_PERMISSIONS[role]],
        builtIn: true,
      })),
      organization: ORGANIZATION_ROLES.map((role) => ({
        id: role,
        name: role,
        description: 'Built-in organization role.',
        permissions: [...ORGANIZATION_ROLE_PERMISSIONS[role]],
        builtIn: true,
      })),
      permissionCatalog: [
        ...PLATFORM_PERMISSIONS.map((code) => ({ code, namespace: 'platform' as const })),
        ...ORGANIZATION_PERMISSIONS.map((code) => ({ code, namespace: 'organization' as const })),
      ],
    };
  }

  private query(value: unknown): string {
    if (typeof value !== 'string') invalid('invalid_query', 'Enter a search term.');
    const query = value.trim();
    if (query.length < 2 || query.length > 200 || /[%_\\]/.test(query)) invalid('invalid_query', 'Enter 2–200 characters without wildcards.');
    return query;
  }

  private get customerUserStore(): PlatformCustomerUserStore {
    if (!this.customerUsers) throw new Error('Platform customer-user management is unavailable.');
    return this.customerUsers;
  }

  private get emailSenderRequired(): EmailSender {
    if (!this.emailSender) throw new Error('Email delivery is unavailable.');
    return this.emailSender;
  }

  private get webPublicUrlRequired(): string {
    if (!this.webPublicUrl) throw new Error('WEB_PUBLIC_URL is unavailable.');
    return this.webPublicUrl;
  }

  private uuid(value: string, field: string): string {
    if (!UUID.test(value)) invalid(`invalid_${field}_id`, `A valid ${field} id is required.`);
    return value;
  }

  private optionalText(value: unknown, field: string, max: number): string | null {
    if (value === null || value === '') return null;
    if (typeof value !== 'string' || value.trim().length > max) invalid(`invalid_${field}`, `${field} is too long.`);
    return value.trim();
  }

  operatorContext(platformRole: PlatformRole | null) {
    // Effective permissions come from the same registry the guard enforces,
    // so the portal can state exactly what this operator may do - and the
    // answer cannot drift from the server-side decision.
    return {
      platformRole,
      permissions: platformRole ? [...PLATFORM_ROLE_PERMISSIONS[platformRole]] : [],
    };
  }

  async listAssignments(actorUserId: string) {
    const assignments = await this.store.listAssignments();
    await this.recordIdentity(actorUserId, 'platform.admin.roles_viewed', {});
    return assignments.map((assignment) => ({
      userId: assignment.userId,
      email: assignment.email,
      status: assignment.status,
      role: assignment.role,
      grantedByUserId: assignment.grantedByUserId,
      grantedAt: assignment.grantedAt.toISOString(),
      revokedAt: assignment.revokedAt?.toISOString() ?? null,
    }));
  }

  async searchUsers(actorUserId: string, rawQuery: unknown) {
    if (typeof rawQuery !== 'string') invalid('invalid_query', 'A search query is required.');
    const query = rawQuery.trim();
    if (query.length < 3 || query.length > 200) {
      invalid('invalid_query', 'Enter between 3 and 200 characters to search users.');
    }
    if (/[\\%_]/.test(query)) {
      invalid('invalid_query', 'Wildcards are not supported.');
    }
    const users = await this.store.searchEligibleUsers(query);
    await this.recordIdentity(actorUserId, 'platform.admin.users_searched', { count: users.length });
    return users.map((user) => ({
      id: user.id,
      email: user.email,
      status: user.status,
      platformRole: user.platformRole,
    }));
  }

  async grantRole(
    actorUserId: string,
    rawUserId: unknown,
    rawRole: unknown,
    rawReason: unknown,
  ) {
    if (typeof rawUserId !== 'string' || !UUID.test(rawUserId)) {
      invalid('invalid_user_id', 'A valid user id is required.');
    }
    if (typeof rawRole !== 'string' || !(PLATFORM_ROLES as readonly string[]).includes(rawRole)) {
      invalid('invalid_role', 'A valid platform role is required.');
    }
    const reason = this.requireReason(rawReason);
    // An operator may not grant themselves any platform role. The guard
    // already restricts this route to PLATFORM_OWNER, but the refusal is
    // stated at the service boundary too, so no future caller can turn this
    // into a self-escalation path by widening the route permission.
    if (rawUserId === actorUserId) {
      invalid('self_role_change_not_allowed', 'You cannot change your own platform role.');
    }
    const user = await this.store.findUser(rawUserId);
    if (!user) throw new NotFoundException();
    if (user.status !== 'ACTIVE') {
      invalid('user_not_active', 'Platform roles can only be granted to active users.');
    }
    // The store commits the assignment and its evidence in one transaction.
    const assignment = await this.store.grantRole({
      userId: rawUserId,
      role: rawRole as PlatformRole,
      grantedByUserId: actorUserId,
      reason,
    });
    if (assignment === 'already_assigned') {
      throw new ConflictException({
        error: {
          code: 'platform_role_already_assigned',
          message: 'That user already holds this platform role. Revoke it before granting a different one.',
        },
      });
    }
    if (assignment === 'last_owner') {
      throw new ConflictException({
        error: { code: 'last_platform_owner', message: 'The last active platform owner cannot be removed.' },
      });
    }
    return {
      userId: assignment.userId,
      email: assignment.email,
      status: assignment.status,
      role: assignment.role,
      grantedByUserId: assignment.grantedByUserId,
      grantedAt: assignment.grantedAt.toISOString(),
      revokedAt: assignment.revokedAt?.toISOString() ?? null,
    };
  }

  async revokeRole(actorUserId: string, rawUserId: unknown, rawReason: unknown) {
    if (typeof rawUserId !== 'string' || !UUID.test(rawUserId)) {
      invalid('invalid_user_id', 'A valid user id is required.');
    }
    const reason = this.requireReason(rawReason);
    const result = await this.store.revokeRole(rawUserId, actorUserId, reason);
    if (result === 'not_found') throw new NotFoundException();
    if (result === 'last_owner') {
      throw new ConflictException({
        error: { code: 'last_platform_owner', message: 'The last active platform owner cannot be removed.' },
      });
    }
    return { userId: rawUserId, revoked: true };
  }

  /**
   * Disables (`suspended`) or reactivates an administrator account. The
   * session guard enforces the resulting status on the next request, so no
   * session bookkeeping is needed here. Self-suspension and removing the
   * last active owner are refused; repeating the current status is an
   * idempotent no-op reported with `changed: false`.
   */
  async setUserSuspended(
    actorUserId: string,
    rawUserId: unknown,
    suspended: boolean,
    rawReason: unknown,
  ) {
    if (typeof rawUserId !== 'string' || !UUID.test(rawUserId)) {
      invalid('invalid_user_id', 'A valid user id is required.');
    }
    const reason = this.requireReason(rawReason);
    if (suspended && rawUserId === actorUserId) {
      invalid('self_account_suspension_not_allowed', 'You cannot disable your own administrator account.');
    }
    const result = await this.store.setUserSuspended({
      userId: rawUserId,
      actorUserId,
      suspended,
      reason,
    });
    if (result === 'not_found') throw new NotFoundException();
    if (result === 'self') {
      invalid('self_account_suspension_not_allowed', 'You cannot disable your own administrator account.');
    }
    if (result === 'last_owner') {
      throw new ConflictException({
        error: { code: 'last_platform_owner', message: 'The last active platform owner cannot be disabled.' },
      });
    }
    return {
      userId: rawUserId,
      status: suspended ? 'SUSPENDED' : 'ACTIVE',
      changed: result === 'suspended' || result === 'reactivated',
    };
  }

  /**
   * A platform-admin change carries a reason from the same five-value
   * vocabulary every other sensitive command uses, and - since W6-05 - a
   * mandatory bounded justification: a role or account change must always be
   * explainable from its audit record, not merely categorised. The store
   * writes it as evidence; it is not a best-effort side effect.
   */
  private requireReason(raw: unknown): PlatformAdminReason {
    if (raw === undefined || raw === null) {
      invalid('invalid_reason', 'An audit reason is required for a platform administrator change.');
    }
    try {
      const reason = auditReason(raw, 'routine_administration');
      if (!reason.justification) {
        invalid(
          'invalid_reason',
          'A justification is required for a platform administrator change.',
        );
      }
      return { reasonCode: reason.reasonCode, justification: reason.justification };
    } catch (error) {
      // The mandatory-justification refusal above is already the actionable
      // error; do not mask it behind the generic vocabulary message.
      if (error instanceof BadRequestException) throw error;
      invalid(
        'invalid_reason',
        'Choose a valid reason code and a justification of at most 300 characters.',
      );
    }
  }

  private async recordIdentity(
    actorUserId: string,
    action: 'platform.admin.roles_viewed' | 'platform.admin.role_granted' | 'platform.admin.role_revoked' | 'platform.admin.users_searched',
    metadata: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    assertKnownAuditAction(action);
    if (!isSafeAuditMetadata(metadata)) {
      throw new Error('Refusing to write audit metadata containing a credential-shaped key.');
    }
    await this.audit.recordIdentity({ actorUserId, action, outcome: 'SUCCESS', metadata });
  }
}

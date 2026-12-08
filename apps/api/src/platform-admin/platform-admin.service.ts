import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  assertKnownAuditAction,
  auditReason,
  isSafeAuditMetadata,
  PLATFORM_ROLE_PERMISSIONS,
  type PlatformRole,
  PLATFORM_ROLES,
} from '@truevine/auth';

import { AUDIT_STORE } from '../auth/tokens.js';
import type { AuditStore } from '../auth/auth.store.js';
import { PLATFORM_ADMIN_STORE } from './tokens.js';
import type { PlatformAdminReason, PlatformAdminStore } from './platform-admin.store.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(code: string, message: string): never {
  throw new BadRequestException({ error: { code, message } });
}

@Injectable()
export class PlatformAdminService {
  constructor(
    @Inject(PLATFORM_ADMIN_STORE) private readonly store: PlatformAdminStore,
    @Inject(AUDIT_STORE) private readonly audit: AuditStore,
  ) {}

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

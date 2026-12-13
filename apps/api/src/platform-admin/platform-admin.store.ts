import type { PlatformRole } from '@truevine/auth';

export interface PlatformAdminAssignment {
  readonly userId: string;
  readonly email: string;
  readonly status: 'ACTIVE' | 'SUSPENDED';
  readonly role: PlatformRole;
  readonly grantedByUserId: string | null;
  readonly grantedAt: Date;
  readonly revokedAt: Date | null;
}

export interface PlatformAdminUser {
  readonly id: string;
  readonly email: string;
  readonly status: 'ACTIVE' | 'SUSPENDED';
  readonly platformRole: PlatformRole | null;
}

export type PlatformInvitationStatus =
  | 'PENDING'
  | 'SENT'
  | 'DELIVERY_FAILED'
  | 'ACCEPTED'
  | 'REVOKED'
  | 'SUPERSEDED'
  | 'EXPIRED';

export interface PlatformAdminInvitation {
  readonly id: string;
  readonly email: string;
  readonly role: PlatformRole;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly acceptedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly supersededAt: Date | null;
  readonly deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  readonly deliveryFailureCode: string | null;
  readonly lastSentAt: Date | null;
}

export type PlatformInvitationAcceptance =
  | { readonly ok: true; readonly userId: string }
  | { readonly ok: false; readonly reason: 'invalid' | 'account_exists' };

export interface PlatformAdminReason {
  readonly reasonCode: string;
  readonly justification?: string | null;
}

/**
 * Outcome of a role grant. `'already_assigned'` is a same-role duplicate;
 * `'last_owner'` means the change would strip the final active platform
 * owner (a role overwrite of an existing owner counts as removal).
 */
export type GrantRoleResult =
  | PlatformAdminAssignment
  | 'already_assigned'
  | 'last_owner';

/**
 * Outcome of disabling/reactivating an administrator account. Repeating the
 * current status is an idempotent no-op (`already_*`) that writes no second
 * audit record; `'self'` and `'last_owner'` are refusals.
 */
export type SetUserSuspendedResult =
  | 'suspended'
  | 'reactivated'
  | 'already_suspended'
  | 'already_active'
  | 'not_found'
  | 'self'
  | 'last_owner';

export interface PlatformAdminStore {
  listAssignments(): Promise<readonly PlatformAdminAssignment[]>;
  findUser(userId: string): Promise<{ readonly id: string; readonly email: string; readonly status: 'ACTIVE' | 'SUSPENDED' } | undefined>;
  searchEligibleUsers(query: string): Promise<readonly PlatformAdminUser[]>;
  grantRole(input: {
    readonly userId: string;
    readonly role: PlatformRole;
    readonly grantedByUserId: string;
    readonly reason: PlatformAdminReason;
  }): Promise<GrantRoleResult>;
  revokeRole(
    userId: string,
    actorUserId: string,
    reason: PlatformAdminReason,
  ): Promise<'revoked' | 'not_found' | 'last_owner'>;
  setUserSuspended(input: {
    readonly userId: string;
    readonly actorUserId: string;
    readonly suspended: boolean;
    readonly reason: PlatformAdminReason;
  }): Promise<SetUserSuspendedResult>;
  countActiveOwners(excludingUserId?: string): Promise<number>;
  listInvitations(): Promise<readonly PlatformAdminInvitation[]>;
  createInvitation(input: {
    readonly actorUserId: string;
    readonly email: string;
    readonly role: PlatformRole;
    readonly tokenHash: string;
    readonly expiresAt: Date;
  }): Promise<PlatformAdminInvitation>;
  findInvitationByTokenHash(tokenHash: string): Promise<
    (PlatformAdminInvitation & { readonly id: string }) | undefined
  >;
  markInvitationDelivery(input: {
    readonly invitationId: string;
    readonly delivered: boolean;
    readonly failureCode?: string;
  }): Promise<void>;
  revokeInvitation(invitationId: string, actorUserId: string): Promise<boolean>;
  acceptInvitation(input: {
    readonly tokenHash: string;
    readonly now: Date;
    readonly existingUserId?: string;
    readonly newUser?: {
      readonly id: string;
      readonly passwordHash: string;
    };
  }): Promise<PlatformInvitationAcceptance>;
}

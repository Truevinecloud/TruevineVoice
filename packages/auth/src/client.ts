/**
 * Client-safe exports from @truevine/auth.
 *
 * This entry point excludes server-only modules that depend on Node.js built-ins
 * (node:crypto, @node-rs/argon2) so it can be safely imported in Next.js client
 * components ('use client') and React Native.
 *
 * DO NOT export from: tokens.ts, passwords.ts, or any module that transitively
 * imports them.
 */

// Permissions and roles - pure TypeScript, no Node dependencies
export {
  can,
  canActAsPlatform,
  canAdministerMemberships,
  canDelegate,
  delegableRoles,
  isCustomDelegablePermission,
  isMutating,
  CUSTOM_ROLE_DELEGABLE_PERMISSIONS,
  MUTATING_ORGANIZATION_PERMISSIONS,
  ORGANIZATION_PERMISSIONS,
  ORGANIZATION_ROLE_PERMISSIONS,
  ORGANIZATION_ROLES,
  PLATFORM_PERMISSIONS,
  PLATFORM_ROLE_PERMISSIONS,
  PLATFORM_ROLES,
  type OrganizationPermission,
  type PlatformPermission,
} from './permissions.js';

export type { OrganizationRole, PlatformRole } from './permissions.js';

// Email validation - pure TypeScript
export {
  checkEmail,
  isValidEmail,
  normalizeEmail,
  MAX_EMAIL_LENGTH,
  type EmailCheck,
  type EmailProblem,
} from './identity.js';

// Audit vocabulary and safety checks - pure TypeScript
export {
  assertKnownAuditAction,
  AUDIT_ACTIONS,
  FORBIDDEN_AUDIT_METADATA_KEYS,
  isKnownAuditAction,
  isSafeAuditMetadata,
  isSafeAuditMetadataKey,
  type AuditAction,
} from './audit.js';

// Errors - pure TypeScript
export {
  AuthError,
  AUTH_ERROR_CODES,
  assignmentFailed,
  assignmentNotFound,
  audioAssetNotFound,
  audioNotConfigured,
  audioOperationConflict,
  audioProviderUnavailable,
  campaignNotFound,
  cannotDelegate,
  cannotRemoveLastOwner,
  invalidAudio,
  invalidCampaign,
  invalidCredentials,
  memberNotFound,
  passwordTooWeak,
  permissionDenied,
  roleAssigned,
  registrationUnavailable,
  roleNameConflict,
  roleNotFound,
  selfUnassignment,
  systemRoleProtected,
  sessionInvalid,
  termsAcceptanceRequired,
  unauthenticated,
  type AuthErrorCode,
} from './errors.js';

// Sensitive audit helpers - pure TypeScript
export {
  auditReason,
  auditJustification,
  sensitiveAudit,
  type AuditReason,
} from './sensitive-audit.js';

// Auth store types - structural interfaces, no implementation
export type {
  AuthStore,
  OrganizationStore,
  PlatformRoleStore,
  ProvisioningStore,
  AuditStore,
  UserRecord,
  SessionRecord,
  OrganizationRecord,
  MembershipRecord,
  InvitationRecord,
  PlatformRoleRecord,
  NewSession,
  NewPasswordResetToken,
  NewEmailVerificationToken,
  NewInvitation,
  NewUser,
  NewOrganization,
  InvitationActivationResult,
  InvitationActivationUser,
  MembershipChangeFailure,
  MembershipChangeResult,
  AuditEventInput,
  IdentityAuditEventInput,
  MembershipRole,
} from './auth.store.js';

export {
  InvitationActivationConflict,
} from './auth.store.js';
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

export type { OrganizationRole } from './permissions.js';

export {
  checkEmail,
  isValidEmail,
  normalizeEmail,
  MAX_EMAIL_LENGTH,
  type EmailCheck,
  type EmailProblem,
} from './identity.js';

export {
  digestsMatch,
  generateToken,
  hashToken,
  INVITATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  SESSION_TTL_MS,
  TOKEN_BYTES,
} from './tokens.js';

export {
  assertKnownAuditAction,
  AUDIT_ACTIONS,
  FORBIDDEN_AUDIT_METADATA_KEYS,
  isKnownAuditAction,
  isSafeAuditMetadata,
  isSafeAuditMetadataKey,
  type AuditAction,
} from './audit.js';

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

export {
  auditReason,
  auditJustification,
  sensitiveAudit,
  type AuditReason,
} from './sensitive-audit.js';

export {
  InvitationActivationConflict,
} from './auth.store.js';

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
  PlatformRole,
} from './auth.store.js';

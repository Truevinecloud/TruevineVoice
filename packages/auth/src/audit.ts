/**
 * Audit action vocabulary.
 *
 * The `action` column in `security_audit_events` is a `varchar`, not a Prisma
 * enum, on purpose: the set of audited actions grows with the product, and a new
 * audit action should not require a migration of a table that cannot be rewritten
 * (it is append-only, enforced by trigger).
 *
 * That flexibility has a cost - nothing forces a writer to use a known action -
 * so the values are listed here and `assertKnownAuditAction` rejects anything
 * else at the point of writing. A typo becomes a failed request rather than an
 * audit row nobody can query later.
 *
 * Naming: dotted, past tense, namespace first. `organization.member.role_changed`
 * says what happened to what, and sorts usefully.
 */

/** Audit actions written by RBAC-001. */
export const AUDIT_ACTIONS = [
  'test_rollout.account_created',
  'test_rollout.provisioned',
  'test_rollout.disabled',
  'test_rollout.owner_authorization_used',
  'test_account.seeded',
  'test_account.disabled',
  'test_organization.created',
  'qa.role_account.provisioned',
  // Authentication and session lifecycle.
  'auth.sign_in.succeeded',
  'auth.sign_in.failed',
  'auth.sign_out',
  'auth.password_reset_requested',
  'auth.password_reset_completed',
  'auth.password_reset_token_reused',
  'auth.email_verification_sent',
  'auth.email_verification_completed',
  'auth.email_verification_token_reused',
  'auth.account_locked',
  'auth.account_deactivated',
  'auth.session_revoked',

  // Terms.
  'terms.accepted',

  // Organization profile.
  'organization.profile_updated',
  'organization.spending_cap_updated',

  // Campaigns (RBAC-003). Campaign rows are tenant-owned; every mutation is
  // recorded against the organization that performed it.
  'campaign.created',
  'campaign.updated',
  'campaign.deleted',
  // Audio content; script text, bytes, object keys and credentials stay out of
  // this long-retained event stream.
  'audio.asset.created',
  'audio.asset.deleted',
  'audio.asset.updated',
  'audio.asset.playback_link_issued',
  'audio.tts.synthesized',
  'audio.operation.started',
  'audio.operation.failed',
  'campaign.audio_selected',

  // Campaign activation, scheduling and the immutable reservation trail that
  // backs them. Activation evidence is atomic with the execution rows it
  // describes.
  'campaign.activated',
  'campaign.activation.created',
  'campaign.recipients_snapshotted',
  'campaign.reservations_held',

  // Contacts and groups. Never include contact PII or raw import data.
  'contact.created',
  'contact.updated',
  'contact.suppressed',
  'contact.voice_consent_recorded',
  'contact_group.created',
  'contact_group.updated',
  'contact_group.deleted',
  'contact_group.member_added',
  'contact_group.member_removed',
  'contact_import.started',
  'contact_import.batch_processed',
  'contact_import.completed',
  'billing.profile_updated',
  'billing.top_up_requested',
  'organization.tariff.created',
  'organization.tariff.updated',
  'organization.tariff.status_changed',
  'organization.owner.provisioned',
  'auth.owner_provisioned',
  'platform.campaign.emergency_stopped',
  'platform.operations_admin.provisioned',
  'platform.owner.bootstrapped',

  // Membership and invitations.
  'organization.member.invited',
  'organization.member.role_changed',
  'organization.member.removed',
  'organization.invitation.revoked',
  'organization.invitation.accepted',
  'organization.ownership.transferred',

  // Custom roles (RBAC). Actions are recorded with sanitized metadata only.
  'custom_role.created',
  'custom_role.updated',
  'custom_role.duplicated',
  'custom_role.deleted',
  'custom_role.assigned',
  'custom_role.unassigned',
  'custom_role.archived',
  'custom_role.restored',

  // Support lookup and diagnostics (RBAC-009). Read-only, but recorded: an
  // operator reading a customer's data is itself an event an auditor must be
  // able to answer for. The searched query string is never recorded - it can
  // contain customer-identifying input - only the fact that a search happened
  // and which non-sensitive filters it used.
  'platform.support.organization_searched',
  'platform.support.organization_viewed',
  'platform.support.diagnostics_viewed',
  'platform.support.access_started',
  'platform.support.access_ended',
  'platform.support.access_revoked',
  'platform.support.access_denied',
  'platform.support.access_expired',
  'platform.support.context_diagnostics_viewed',
  'platform.support.user_searched',
  'platform.support.user_viewed',
  'platform.support.audit_viewed',
  'platform.support.overview_viewed',
  'platform.support.diagnostics_overview_viewed',

  // Technical diagnostics (RBAC-010). Read-only infrastructure facts - health,
  // provider and queue availability, log-storage availability, the platform
  // audit trail - but recorded like any other operator read, so "who was
  // looking at the platform's internals?" has an answer.
  'platform.technical.overview_viewed',
  'platform.technical.providers_viewed',
  'platform.technical.queues_viewed',
  'platform.technical.logs_viewed',
  'platform.technical.audit_viewed',

  // Read-only Admin / Auditor (RBAC-011). An auditor's read of platform
  // metadata or the audit trail is itself an event an auditor must be able to
  // answer for, exactly as support and technical reads are. The role mutates
  // nothing, so no mutation action is added for it.
  'platform.audit.overview_viewed',
  'platform.audit.organizations_viewed',
  'platform.audit.audit_viewed',

  // Payment-provider configuration (MTN MoMo / Airtel Money). These events
  // record that a credential set changed or an environment was activated, but
  // never the credential values, the encrypted envelope, or the callback URL:
  // a callback URL can itself contain a routing token.
  'platform.payment_provider.configurations_viewed',
  'platform.payment_provider.configuration_viewed',
  'platform.payment_provider.configured',
  'platform.payment_provider.activated',
  'platform.payment_provider.deactivated',
  'platform.voice_provider.configured',
  'platform.voice_provider.activated',
  'platform.voice_provider.deactivated',
  'platform.voice_provider.credentials_rotated',
  'platform.voice_provider.credentials_reencrypted',

  // Email-provider configuration (FE-002). Same rule as payment providers:
  // these events record that a configuration changed, never credential
  // values, envelopes, endpoints that could carry a key, or message bodies.
  'platform.email_provider.configurations_viewed',
  'platform.email_provider.configuration_viewed',
  'platform.email_provider.created',
  'platform.email_provider.configured',
  'platform.email_provider.credentials_rotated',
  'platform.email_provider.activated',
  'platform.email_provider.deactivated',
  'platform.email_provider.enabled_changed',
  'platform.email_provider.connection_tested',
  'platform.email_provider.test_email_sent',
  'platform.email_provider.template_updated',
  'platform.registration_settings.updated',
  'platform.email_provider.delivery_logs_viewed',
  'platform.email_provider.readiness_viewed',

  'platform.admin.roles_viewed',
  'platform.admin.role_granted',
  'platform.admin.role_revoked',
  'platform.admin.users_searched',
  // W6-05: disabling or reactivating a platform administrator account. The
  // status change and this record commit in one transaction, exactly like a
  // role grant/revoke above.
  'platform.admin.user_suspended',
  'platform.admin.user_reactivated',
  'platform.user.profile_updated',
  'platform.user.suspended',
  'platform.user.reactivated',
  'platform.user.sessions_revoked',
  'platform.user.password_reset_requested',
  'platform.user.verification_resent',
  'platform.user.invited',
  'platform.admin.invitation_created',
  'platform.admin.invitation_sent',
  'platform.admin.invitation_delivery_failed',
  'platform.admin.invitation_revoked',
  'platform.admin.invitation_accepted',
  'platform.user.membership_role_changed',
  'platform.user.membership_removed',

  // W6-05: organization suspension lifecycle (platform:tenant:suspend). The
  // suspension column change and this record commit in one transaction.
  'platform.organization.suspended',
  'platform.organization.reactivated',
  'platform.organization.archived',
  'platform.organization.activation_pending',
  'platform.organization.onboarded',
  'platform.organization.invitation_issued',
  'platform.organization.updated',
  'organization.invitation.revoked',
  'organization.invitation.resent',

  // Platform billing administration (RBAC-008).
  'platform.billing.overview_viewed',
  'platform.billing.organizations_viewed',
  'platform.billing.organization_viewed',
  'platform.billing.wallets_viewed',
  'platform.billing.transactions_viewed',
  'platform.billing.payments_viewed',
  'platform.billing.reconciliation_viewed',
  'platform.billing.audit_viewed',
  'platform.billing.wallet_adjusted',

  // Authorization denials. A trail of successes alone cannot answer "was this an
  // attack?", so refusals are recorded too.
  'authorization.denied',
  'platform.access.denied',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

const KNOWN_ACTIONS: ReadonlySet<string> = new Set<string>(AUDIT_ACTIONS);

/** Whether `action` is one this codebase knows how to interpret. */
export function isKnownAuditAction(action: string): action is AuditAction {
  return KNOWN_ACTIONS.has(action);
}

/**
 * Throws when `action` is not in the vocabulary.
 *
 * Called by the audit writer rather than trusted to callers, because the whole
 * point of the string column is that the database will not check it.
 */
export function assertKnownAuditAction(action: string): asserts action is AuditAction {
  if (!isKnownAuditAction(action)) {
    throw new Error(
      `Unknown audit action "${action}". Add it to AUDIT_ACTIONS in @truevine/auth ` +
        'so audit queries can rely on the vocabulary.',
    );
  }
}

/**
 * Keys that must never appear in audit metadata.
 *
 * The audit trail is read by support and platform staff and is retained
 * indefinitely, so it must not become a place secrets are copied into. The
 * writer checks metadata keys against this list.
 */
export const FORBIDDEN_AUDIT_METADATA_KEYS: ReadonlySet<string> = new Set([
  'accesstoken',
  'clientsecret',
  'connectionstring',
  'cardnumber',
  'cvv',
  'paymentcredentials',
  'password',
  'newpassword',
  'currentpassword',
  'passwordhash',
  'token',
  'tokenhash',
  'sessiontoken',
  'refreshtoken',
  'secret',
  'authorization',
  'cookie',
  'apikey',
  'privatekey',
  'credential',
  'dsn',
]);

/** Whether a metadata key is safe to record. */
export function isSafeAuditMetadataKey(key: string): boolean {
  return !FORBIDDEN_AUDIT_METADATA_KEYS.has(key.toLowerCase().replace(/[^a-z0-9]/g, ''));
}

/**
 * Whether a metadata object is safe to record.
 *
 * Checks normalized keys at every object depth and bounds JSON values.
 * Callers must still project safe values; this is not proof that arbitrary
 * free text cannot contain a secret.
 */
export function isSafeAuditMetadata(metadata: Readonly<Record<string, unknown>>): boolean {
  const seen = new Set<object>();
  const safe = (value: unknown, depth: number): boolean => {
    if (depth > 12) return false;
    if (value === null || typeof value === 'boolean') return true;
    if (typeof value === 'string') return value.length <= 2048;
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value !== 'object' || seen.has(value)) return false;
    seen.add(value);
    const result = Array.isArray(value)
      ? value.length <= 100 && value.every((item) => safe(item, depth + 1))
      : Object.getPrototypeOf(value) === Object.prototype &&
        Object.entries(value).every(
          ([name, item]) => isSafeAuditMetadataKey(name) && safe(item, depth + 1),
        );
    seen.delete(value);
    return result;
  };
  return safe(metadata, 0);
}



'use client';

/**
 * Email-provider configuration UI types and shared helpers.
 *
 * The page never sees a stored credential. The API returns credential field
 * names and presence only, so a saved secret is shown as "Saved" and its
 * replacement input starts blank. Status labels keep the four states the
 * operator must not confuse distinct: saved, connection verified, sender
 * verification required, and delivery (test-email) verified.
 */

export type EmailEnvironment = 'TEST' | 'PRODUCTION';

export type EmailProviderViewStatus =
  | 'NOT_CONFIGURED'
  | 'CONFIGURATION_SAVED'
  | 'CONNECTION_VERIFIED'
  | 'CONNECTION_FAILED'
  | 'SENDER_VERIFICATION_REQUIRED'
  | 'ACTIVE'
  | 'DISABLED';

export type CredentialFieldView = {
  name: string;
  label: string;
  secret: boolean;
  present: boolean;
  hint: string;
};

export type EmailProviderView = {
  id: string;
  environment: EmailEnvironment;
  providerKey: string;
  displayName: string;
  transport: string;
  status: EmailProviderViewStatus;
  configured: boolean;
  enabled: boolean;
  isActive: boolean;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpSecurity: string | null;
  smtpUsernameConfigured: boolean;
  endpoint: string | null;
  senderName: string;
  senderEmail: string;
  replyToEmail: string | null;
  timeoutMs: number;
  credentialFields: CredentialFieldView[];
  connectionStatus: string;
  lastConnectionTestAt: string | null;
  lastConnectionError: string | null;
  lastTestEmailAt: string | null;
  lastTestEmailStatus: string | null;
  configuredAt: string | null;
  activatedAt: string | null;
  deactivatedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: { userId: string; email: string };
  activationBlockedReason:
    | 'credentials_required'
    | 'connection_verification_required'
    | 'provider_disabled'
    | null;
  guidance: string;
};

export type SmtpPreset = {
  key: string;
  displayName: string;
  host: string;
  port: number;
  security: string;
  guidance: string;
};

export type HttpPreset = {
  key: string;
  displayName: string;
  transport: string;
  endpoint: string;
  guidance: string;
};

export type ComingSoonItem = { key: string; displayName: string; detail: string };

export type EmailProvidersView = {
  providers: EmailProviderView[];
  smtpPresets: SmtpPreset[];
  httpPresets: HttpPreset[];
  comingSoonProviders: ComingSoonItem[];
};

export type ReadinessView = {
  environment: string;
  activeSource: string;
  activeProvider: { id: string; displayName: string; providerKey: string; environment: string } | null;
  checks: {
    emailProviderConfigured: boolean;
    emailConnectionVerified: boolean;
    emailSenderReady: boolean;
    emailDeliveryVerified: boolean;
    legalDocumentsApproved: boolean;
    publicRegistrationEnabled: boolean;
  };
  emailReady: boolean;
  prerequisitesMet: boolean;
  registrationReady: boolean;
};

export type TemplateView = {
  key: string;
  name: string;
  description: string;
  mandatory: boolean;
  enabled: boolean;
  version: number;
  subject: string;
  textBody: string;
  htmlBody: string;
  variables: string[];
};

export type TemplatesView = { templates: TemplateView[]; comingSoon: ComingSoonItem[] };

export type DeliveryLogRow = {
  id: string;
  at: string;
  workflow: string;
  recipientMasked: string;
  providerLabel: string;
  providerKey: string;
  environment: string;
  status: string;
  transport: string;
  retryCount: number;
  providerMessageRef: string | null;
  failureReason: string | null;
};

export type DeliveryLogsView = {
  total: number;
  page: number;
  take: number;
  rows: DeliveryLogRow[];
};

export type HistoryEvent = {
  action: string;
  outcome: string;
  at: string;
  actorUserId: string;
  metadata: Record<string, unknown>;
};

export function statusLabel(status: EmailProviderViewStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'Active';
    case 'CONNECTION_VERIFIED':
      return 'Connection verified';
    case 'SENDER_VERIFICATION_REQUIRED':
      return 'Sender verification required';
    case 'CONNECTION_FAILED':
      return 'Connection failed';
    case 'CONFIGURATION_SAVED':
      return 'Configuration saved';
    case 'DISABLED':
      return 'Disabled';
    default:
      return 'Not configured';
  }
}

export function activationBlockedText(reason: EmailProviderView['activationBlockedReason']): string | null {
  switch (reason) {
    case 'credentials_required':
      return 'Save credentials before this provider can be activated.';
    case 'connection_verification_required':
      return 'Test the connection successfully before this provider can be activated.';
    case 'provider_disabled':
      return 'Enable this provider before activating it.';
    default:
      return null;
  }
}

/** A user-facing explanation for a failed request, without echoing upstream detail. */
export function describeFailure(status: number): string {
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 403) return 'This account does not have email-provider configuration access.';
  if (status === 409)
    return 'The configuration changed, is active, or cannot be activated yet. Reload the page for the current state.';
  if (status === 429) return 'Too many test emails for this provider in the last hour. Wait before sending another.';
  if (status === 503)
    return 'Email credential storage is not configured on the server. No change was made.';
  if (status === 400) return 'Some values were rejected. Check the fields and try again.';
  return 'The request did not complete. No change was confirmed.';
}

export function formatWhen(value: string | null): string {
  return value ?? '—';
}

export function EmailProvidersLoading() {
  return (
    <p className="notice" role="status">
      Loading email providers…
    </p>
  );
}

export function EmailProvidersFailure({ status }: { status: number }) {
  return (
    <p className={`notice ${status === 400 ? 'form-error' : ''}`} role="alert">
      {describeFailure(status)}
    </p>
  );
}

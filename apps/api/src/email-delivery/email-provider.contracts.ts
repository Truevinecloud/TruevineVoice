/**
 * Email-provider contracts: the saveable provider keys, their presets and
 * credential field contracts.
 *
 * A preset only prefills connection fields. What is *supported* is decided
 * by the adapters that exist in `@truevine/messaging`:
 *
 * - SMTP keys (custom, Zoho, Microsoft 365, Brevo, SendGrid relay) all use
 *   the one SMTP adapter.
 * - `RESEND_HTTP` uses the Resend adapter.
 * - `CUSTOM_HTTP` uses the generic HTTP transport and its documented
 *   `{ from?, reply_to?, to, subject, text }` payload.
 *
 * Provider APIs without an implemented, tested adapter (Microsoft Graph,
 * Brevo HTTP, SendGrid HTTP) are listed as Coming Soon and cannot be saved.
 * Nothing here may claim support that has not been implemented.
 */

export const EMAIL_ENVIRONMENTS = ['TEST', 'PRODUCTION'] as const;
export type EmailProviderEnvironment = (typeof EMAIL_ENVIRONMENTS)[number];

export const SMTP_PROVIDER_KEYS = [
  'CUSTOM_SMTP',
  'ZOHO_SMTP',
  'MICROSOFT365_SMTP',
  'BREVO_SMTP',
  'SENDGRID_SMTP',
] as const;
export type SmtpProviderKey = (typeof SMTP_PROVIDER_KEYS)[number];

export const HTTP_PROVIDER_KEYS = ['RESEND_HTTP', 'CUSTOM_HTTP'] as const;
export type HttpProviderKey = (typeof HTTP_PROVIDER_KEYS)[number];

export const EMAIL_PROVIDER_KEYS = [...SMTP_PROVIDER_KEYS, ...HTTP_PROVIDER_KEYS] as const;
export type EmailProviderKey = (typeof EMAIL_PROVIDER_KEYS)[number];

export type EmailProviderTransport = 'SMTP' | 'RESEND_HTTP' | 'CUSTOM_HTTP';

export function isEmailProviderKey(value: unknown): value is EmailProviderKey {
  return (
    typeof value === 'string' &&
    (EMAIL_PROVIDER_KEYS as readonly string[]).includes(value)
  );
}

export function isSmtpProviderKey(key: EmailProviderKey): key is SmtpProviderKey {
  return (SMTP_PROVIDER_KEYS as readonly string[]).includes(key);
}

export function isEmailEnvironment(value: unknown): value is EmailProviderEnvironment {
  return value === 'TEST' || value === 'PRODUCTION';
}

export interface SmtpPreset {
  readonly displayName: string;
  readonly host: string;
  readonly port: number;
  readonly security: 'TLS' | 'STARTTLS' | 'NONE';
  readonly guidance: string;
}

export const SMTP_PROVIDER_PRESETS: Readonly<Record<SmtpProviderKey, SmtpPreset>> = Object.freeze({
  CUSTOM_SMTP: {
    displayName: 'Custom SMTP',
    host: '',
    port: 587,
    security: 'STARTTLS',
    guidance:
      'Any SMTP server that accepts password authentication. Use port 465 with TLS for implicit-TLS servers, or 587 with STARTTLS.',
  },
  ZOHO_SMTP: {
    displayName: 'Zoho Mail (SMTP)',
    host: 'smtp.zoho.com',
    port: 587,
    security: 'STARTTLS',
    guidance:
      'Use your full Zoho mailbox address as the username. Regional accounts may need smtp.zoho.in or smtp.zoho.eu. Zoho app-specific passwords are recommended over the account password.',
  },
  MICROSOFT365_SMTP: {
    displayName: 'Microsoft 365 (SMTP)',
    host: 'smtp.office365.com',
    port: 587,
    security: 'STARTTLS',
    guidance:
      'Use the mailbox address as both username and sender. Tenant policy may disable SMTP AUTH or basic authentication; if sign-in is refused, enable SMTP AUTH for the mailbox in the Microsoft 365 admin center.',
  },
  BREVO_SMTP: {
    displayName: 'Brevo (SMTP relay)',
    host: 'smtp-relay.brevo.com',
    port: 587,
    security: 'STARTTLS',
    guidance:
      'Use the SMTP login shown in Brevo under SMTP & API as the username, and an SMTP key (not the account password) as the password. The sender must be a verified sender or domain in Brevo.',
  },
  SENDGRID_SMTP: {
    displayName: 'SendGrid (SMTP relay)',
    host: 'smtp.sendgrid.com',
    port: 587,
    security: 'STARTTLS',
    guidance:
      'Use the literal username "apikey" and your SendGrid API key as the password. The sender must be a verified identity in SendGrid.',
  },
});

export interface HttpPreset {
  readonly displayName: string;
  readonly transport: 'RESEND_HTTP' | 'CUSTOM_HTTP';
  readonly endpoint: string;
  readonly guidance: string;
}

export const HTTP_PROVIDER_PRESETS: Readonly<Record<HttpProviderKey, HttpPreset>> = Object.freeze({
  RESEND_HTTP: {
    displayName: 'Resend',
    transport: 'RESEND_HTTP',
    endpoint: 'https://api.resend.com/emails',
    guidance:
      'Create an API key in Resend with sending permission. The From address must use a domain verified in Resend (or the shared onboarding address while testing).',
  },
  CUSTOM_HTTP: {
    displayName: 'Custom HTTP email API',
    transport: 'CUSTOM_HTTP',
    endpoint: '',
    guidance:
      'Your endpoint receives POST JSON { from?, reply_to?, to, subject, text } and must answer 2xx to accept a message. The Authorization header credential is sent as configured.',
  },
});

/** Provider integrations without a tested adapter yet. Shown, never saveable. */
export interface ComingSoonProvider {
  readonly key: string;
  readonly displayName: string;
  readonly detail: string;
}

export const EMAIL_PROVIDER_COMING_SOON: readonly ComingSoonProvider[] = [
  {
    key: 'MICROSOFT365_GRAPH',
    displayName: 'Microsoft Graph API (OAuth)',
    detail:
      'Microsoft Graph mail sending needs an OAuth app registration and token flow that is not implemented yet. Use the Microsoft 365 SMTP preset meanwhile.',
  },
  {
    key: 'BREVO_HTTP',
    displayName: 'Brevo HTTP API',
    detail: 'The Brevo HTTP API adapter is not implemented yet. Use the Brevo SMTP relay preset meanwhile.',
  },
  {
    key: 'SENDGRID_HTTP',
    displayName: 'SendGrid HTTP API',
    detail: 'The SendGrid HTTP API adapter is not implemented yet. Use the SendGrid SMTP relay preset meanwhile.',
  },
];

export function transportOf(key: EmailProviderKey): EmailProviderTransport {
  if (isSmtpProviderKey(key)) return 'SMTP';
  return HTTP_PROVIDER_PRESETS[key].transport;
}

export interface EmailCredentialFieldContract {
  readonly name: string;
  readonly label: string;
  readonly secret: boolean;
  readonly hint: string;
}

/**
 * The secret fields each transport stores. Exactly one secret per provider:
 * SMTP password/app password, Resend API key, or the custom HTTP
 * Authorization header value. Usernames and endpoints are configuration,
 * saved as plain columns and never returned as credentials.
 */
export const EMAIL_CREDENTIAL_FIELDS: Readonly<
  Record<EmailProviderTransport, readonly EmailCredentialFieldContract[]>
> = Object.freeze({
  SMTP: [
    {
      name: 'password',
      label: 'Password / app password / API key',
      secret: true,
      hint: 'SMTP password, app password, or the provider SMTP key where the provider issues one instead of a password.',
    },
  ],
  RESEND_HTTP: [
    {
      name: 'apiKey',
      label: 'Resend API key',
      secret: true,
      hint: 'A Resend API key with sending permission. Stored encrypted and never shown again.',
    },
  ],
  CUSTOM_HTTP: [
    {
      name: 'authorizationHeader',
      label: 'Authorization header value',
      secret: true,
      hint: 'The full Authorization header value your endpoint expects, for example "Bearer …". Stored encrypted and never shown again.',
    },
  ],
});

/** Template contracts for the template-management section. */
export interface EmailTemplateContract {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  /** Mandatory security workflows cannot be disabled from the console. */
  readonly mandatory: boolean;
}

export const EMAIL_TEMPLATE_CONTRACTS: readonly EmailTemplateContract[] = [
  {
    key: 'email-verification',
    name: 'Email verification',
    description:
      'Sent after registration and on resend. The account cannot sign in until the link is redeemed.',
    mandatory: true,
  },
  {
    key: 'password-reset',
    name: 'Password reset',
    description: 'Sent when a password reset is requested. The link expires and is single-use.',
    mandatory: true,
  },
  {
    key: 'organization-invitation',
    name: 'Organization invitation',
    description: 'Sent when a member is invited to an organization. Accepting also activates invited accounts.',
    mandatory: true,
  },
];

/**
 * Notifications assessed for FE-002 that have no existing event today. They
 * are shown as Coming Soon rather than invented: no welcome, payment,
 * campaign-completion, low-balance or security-notification events are
 * wired in this release.
 */
export const EMAIL_OPTIONAL_TEMPLATES_COMING_SOON: readonly ComingSoonProvider[] = [
  { key: 'welcome', displayName: 'Welcome email', detail: 'No welcome-email event exists yet.' },
  {
    key: 'payment-confirmation',
    displayName: 'Payment confirmation',
    detail: 'No payment-confirmation email event exists yet.',
  },
  {
    key: 'campaign-completion',
    displayName: 'Campaign completion notification',
    detail: 'No campaign-completion email event exists yet.',
  },
  {
    key: 'low-wallet-balance',
    displayName: 'Low wallet balance notification',
    detail: 'No low-balance email event exists yet.',
  },
  {
    key: 'security-notification',
    displayName: 'Security notification',
    detail: 'No security-notification email event exists yet. Password-reset mail already covers credential recovery.',
  },
];

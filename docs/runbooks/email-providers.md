# Email providers runbook

Super Admin → Settings → Email Providers manages the transactional email
provider used for registration verification, password resets and
organization invitations. Only `PLATFORM_OWNER` holds
`platform:email:read` / `platform:email:configure`.

## Sender precedence

1. **Active database-managed provider** for the runtime environment
   (`PRODUCTION` in production, `TEST` otherwise), when one is activated.
   Credentials are decrypted per send.
2. **Legacy environment transport** otherwise:
   `EMAIL_TRANSPORT`, `EMAIL_ENDPOINT`, `EMAIL_AUTHORIZATION_HEADER`,
   `EMAIL_CAPTURE_DIRECTORY`.

An active database provider therefore overrides legacy environment email
configuration. Deactivating it restores the legacy behaviour. Decryption
failure of an active provider **fails closed**: sends throw rather than
silently falling back to a different provider than the operator activated.

## Encryption keys

- `EMAIL_PROVIDER_ENCRYPTION_KEY` — base64-encoded 32-byte AES-256-GCM key
  for email-provider credentials saved in the console.
- When unset, `PAYMENT_CREDENTIAL_ENCRYPTION_KEY` (already required in
  production) is reused. Either way the key is a bootstrap secret: it is set
  by the deployment operator, never entered in the admin UI, and never
  committed. Rotating the key without re-saving credentials makes stored
  ciphertext undecryptable (fail closed).
- Credential writes return 503 `credential_encryption_unavailable` when no
  key is configured; nothing is stored in plaintext.

## Activating a provider

1. Add the provider (TEST or PRODUCTION environment), save credentials.
   Saving never activates the provider and never enables registration.
2. **Test connection** — uses the adapter's own verification (SMTP greeting/
   auth, Resend domains check, custom-HTTP probe). Success sets
   `VERIFIED`; it does not send mail.
3. **Send test email** — requires a recipient and explicit confirmation,
   rate-limited to 5/hour per provider. `ACCEPTED` means the provider
   accepted the message, **not** confirmed inbox delivery.
4. **Activate** — requires saved credentials, enabled, and `VERIFIED`
   connection. Activating deactivates the previously active provider in the
   same environment (one active per environment, enforced by a partial
   unique index).

Credential rotation or clearing requires deactivating first and resets
connection status to `UNVERIFIED`. All reads and writes are audited
(`platform.email_provider.*`); audit metadata contains field names and
outcomes only, never values.

## Registration prerequisites

Public registration requires **both** gates, checked on every request:

1. **Deployment gate (emergency disable):**
   `PUBLIC_REGISTRATION_ENABLED=true` in the deployment environment. When
   off, registration is closed regardless of any console setting, and the
   console cannot override it.
2. **Runtime setting:** Super Admin → Settings → Email Providers →
   Registration Settings, enabled by a `PLATFORM_OWNER` under explicit
   confirmation. Enabling is refused by the server unless legal documents
   are approved (`LEGAL_DOCUMENTS_APPROVED=true`, set only after the owner
   approves and publishes the documents) and an active email provider is
   connection-verified with an accepted test email. Disabling is always
   allowed. Every change is audited
   (`platform.registration_settings.updated`, immutable identity-audit row);
   absence of the runtime row means closed (fail closed).

Configuring or activating email never flips either gate by itself. The
readiness panel and the Registration Settings tab report each prerequisite
and its blocker separately.

## Supported providers

- SMTP: Custom, Zoho, Microsoft 365, Brevo relay, SendGrid relay (one SMTP
  adapter; presets prefill host/port/security only).
- Resend HTTP API.
- Custom HTTP endpoint receiving
  `POST { from?, reply_to?, to, subject, text }`.

Microsoft Graph, Brevo HTTP and SendGrid HTTP have no adapter yet and are
shown as Coming Soon; they cannot be saved.

## Templates and logs

Mandatory templates (email verification, password reset, organization
invitation) cannot be disabled. Previews are synthetic (`example.invalid`
links, no real tokens). Delivery logs store masked recipients, workflow,
provider, status and sanitized failure codes — never bodies, tokens or full
addresses. `ACCEPTED` is provider acceptance, not inbox delivery.

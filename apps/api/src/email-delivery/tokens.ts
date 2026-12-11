/**
 * Tokens owned by the email-delivery module.
 *
 * `EMAIL_DELIVERY_SENDER` is the `EmailSender` the rest of the API sends
 * through (AuthModule re-exports it under its own `EMAIL_SENDER` token).
 * Keeping resolution behind this module is what lets a database-managed
 * provider replace the legacy environment transport without touching the
 * services that send verification, reset and invitation mail.
 */
export const EMAIL_PROVIDER_STORE = Symbol('EMAIL_PROVIDER_STORE');
export const EMAIL_CREDENTIAL_CIPHER = Symbol('EMAIL_CREDENTIAL_CIPHER');
export const EMAIL_DELIVERY_SENDER = Symbol('EMAIL_DELIVERY_SENDER');

/**
 * `@truevine/messaging` - outbound messaging for Truevine Voice.
 *
 * Framework-agnostic. Contains no provider SDK: a transport is an implementation
 * of {@link EmailSender} behind an interface, so a provider change is absorbed
 * here rather than leaking into the services that send mail. The SMTP adapter
 * (`smtp.ts`) is the one place a protocol library (nodemailer) is used, and it
 * stays inside that adapter.
 */

export * from './email.js';
export * from './smtp.js';
export * from './resend.js';

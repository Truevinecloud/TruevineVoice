/**
 * SMTP transport for transactional email.
 *
 * This is the only file in the messaging package that speaks SMTP. It is an
 * adapter behind the {@link EmailSender} interface: callers pass a fully
 * rendered message and never see hostnames, credentials or protocol errors.
 *
 * Errors are reduced to sanitized codes ({@link EmailTransportError}): a raw
 * SMTP error can contain the server banner, the authenticated username or a
 * provider address, and callers log failures.
 *
 * Nodemailer is used strictly as an SMTP protocol client inside this adapter
 * (added for FE-002 email-provider management). It is not imported anywhere
 * else, and no provider SDK types leak across this boundary.
 */

import { createTransport, type Transporter } from 'nodemailer';

import {
  EmailTransportError,
  fingerprint,
  type EmailMessage,
  type EmailSender,
  type EmailSendReceipt,
} from './email.js';

export type SmtpSecurity = 'TLS' | 'STARTTLS' | 'NONE';

export interface SmtpEmailSenderOptions {
  readonly host: string;
  readonly port: number;
  readonly security: SmtpSecurity;
  /** Omit for an unauthenticated relay. */
  readonly username?: string;
  /** Encrypted at rest by the caller; held only for this sender's lifetime. */
  readonly password?: string;
  readonly fromName: string;
  readonly fromAddress: string;
  readonly replyTo?: string;
  readonly timeoutMs?: number;
  /** Test seam: builds the underlying transporter. Production uses nodemailer. */
  readonly transporterFactory?: (options: SmtpTransportOptions) => SmtpTransporterLike;
}

export interface SmtpTransportOptions {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly requireTLS: boolean;
  readonly auth?: { readonly user: string; readonly pass: string };
  readonly connectionTimeout: number;
  readonly greetingTimeout: number;
  readonly socketTimeout: number;
}

/** The slice of a transporter this adapter uses. */
export interface SmtpTransporterLike {
  verify(): Promise<boolean>;
  sendMail(mail: {
    from: { readonly name: string; readonly address: string };
    replyTo?: string;
    to: string;
    subject: string;
    text: string;
  }): Promise<{ readonly messageId: string }>;
  close?: () => void;
}

export type SmtpVerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string };

function defaultTransporterFactory(options: SmtpTransportOptions): SmtpTransporterLike {
  const transporter: Transporter = createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    requireTLS: options.requireTLS,
    ...(options.auth !== undefined ? { auth: options.auth } : {}),
    connectionTimeout: options.connectionTimeout,
    greetingTimeout: options.greetingTimeout,
    socketTimeout: options.socketTimeout,
    tls: { rejectUnauthorized: true },
  });
  return {
    verify: () => transporter.verify(),
    sendMail: async (mail) => {
      const info = await transporter.sendMail({
        from: { name: mail.from.name, address: mail.from.address },
        ...(mail.replyTo !== undefined ? { replyTo: mail.replyTo } : {}),
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
      });
      return { messageId: info.messageId };
    },
    close: () => transporter.close(),
  };
}

/** Reduces an unknown SMTP failure to a log-safe code. Never echoes the error. */
export function smtpFailureCode(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const record = error as { code?: unknown; responseCode?: unknown };
    const code = typeof record.code === 'string' ? record.code : '';
    const responseCode = typeof record.responseCode === 'number' ? record.responseCode : undefined;

    if (code === 'EAUTH' || responseCode === 535) return 'AUTH_FAILED';
    if (code === 'ETIMEDOUT') return 'TIMEOUT';
    if (
      code === 'ECONNECTION' ||
      code === 'ESOCKET' ||
      code === 'ECONNREFUSED' ||
      code === 'ENOTFOUND' ||
      code === 'EHOSTUNREACH' ||
      code === 'EAI_AGAIN'
    ) {
      return 'CONNECTION_FAILED';
    }
    if (
      code.startsWith('CERT_') ||
      code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
      code === 'ERR_TLS_CERT_ALTNAME_INVALID'
    ) {
      return 'TLS_FAILED';
    }
    if (responseCode !== undefined) {
      if (responseCode >= 400 && responseCode < 500) return 'PROVIDER_TEMPORARY_FAILURE';
      if (responseCode >= 500) return 'PROVIDER_REJECTED';
    }
  }
  return 'PROVIDER_ERROR';
}

export class SmtpEmailSender implements EmailSender {
  readonly #options: SmtpEmailSenderOptions;
  readonly #factory: (options: SmtpTransportOptions) => SmtpTransporterLike;

  constructor(options: SmtpEmailSenderOptions) {
    this.#options = options;
    this.#factory = options.transporterFactory ?? defaultTransporterFactory;
  }

  #transportOptions(): SmtpTransportOptions {
    const timeoutMs = this.#options.timeoutMs ?? 10_000;
    return {
      host: this.#options.host,
      port: this.#options.port,
      secure: this.#options.security === 'TLS',
      requireTLS: this.#options.security === 'STARTTLS',
      ...(this.#options.username !== undefined
        ? { auth: { user: this.#options.username, pass: this.#options.password ?? '' } }
        : {}),
      connectionTimeout: timeoutMs,
      greetingTimeout: timeoutMs,
      socketTimeout: timeoutMs,
    };
  }

  /**
   * Verifies that the server is reachable and accepts our authentication.
   * A successful verify proves connection + credentials only; it is never
   * treated as proof that a message can be delivered.
   */
  async verify(): Promise<SmtpVerifyResult> {
    const transporter = this.#factory(this.#transportOptions());
    try {
      await transporter.verify();
      return { ok: true };
    } catch (error) {
      return { ok: false, code: smtpFailureCode(error) };
    } finally {
      transporter.close?.();
    }
  }

  async send(message: EmailMessage): Promise<EmailSendReceipt> {
    const transporter = this.#factory(this.#transportOptions());
    try {
      const info = await transporter.sendMail({
        from: { name: this.#options.fromName, address: this.#options.fromAddress },
        ...(this.#options.replyTo !== undefined ? { replyTo: this.#options.replyTo } : {}),
        to: message.to,
        subject: message.subject,
        text: message.body,
      });
      return {
        template: message.template,
        to: message.to,
        bodyFingerprint: fingerprint(message.body),
        delivered: true,
        transport: 'smtp',
        providerMessageRef: info.messageId,
      };
    } catch (error) {
      throw new EmailTransportError(smtpFailureCode(error));
    } finally {
      transporter.close?.();
    }
  }
}

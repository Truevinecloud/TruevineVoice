/**
 * Resend HTTP transport for transactional email.
 *
 * Resend's payload shape differs from the generic HTTP transport
 * (`{ from, to: [...], subject, text }` with a Bearer API key), so it gets
 * its own adapter behind {@link EmailSender} rather than bending the generic
 * one. Response bodies are never surfaced: failures become sanitized codes
 * ({@link EmailTransportError}) because callers log them.
 */

import {
  EmailTransportError,
  emailFailureCodeForStatus,
  fingerprint,
  type EmailMessage,
  type EmailSender,
  type EmailSendReceipt,
} from './email.js';

export const RESEND_DEFAULT_ENDPOINT = 'https://api.resend.com/emails';

export interface ResendHttpEmailSenderOptions {
  /** Full send endpoint. Defaults to Resend's production API. */
  readonly endpoint?: string;
  readonly apiKey: string;
  readonly fromName: string;
  readonly fromAddress: string;
  readonly replyTo?: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export type ResendVerifyResult =
  | { readonly ok: true; readonly senderVerified?: boolean }
  | { readonly ok: false; readonly code: string };

function apiOrigin(endpoint: string): string {
  try {
    return new URL(endpoint).origin;
  } catch {
    return 'https://api.resend.com';
  }
}

function failureCodeFor(error: unknown): string {
  if (error instanceof EmailTransportError) return error.code;
  if (error !== null && typeof error === 'object') {
    const name = (error as { name?: unknown }).name;
    if (name === 'TimeoutError' || name === 'AbortError') return 'TIMEOUT';
  }
  return 'CONNECTION_FAILED';
}

export class ResendHttpEmailSender implements EmailSender {
  readonly #endpoint: string;
  readonly #apiKey: string;
  readonly #fromName: string;
  readonly #fromAddress: string;
  readonly #replyTo?: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;

  constructor(options: ResendHttpEmailSenderOptions) {
    this.#endpoint = options.endpoint ?? RESEND_DEFAULT_ENDPOINT;
    this.#apiKey = options.apiKey;
    this.#fromName = options.fromName;
    this.#fromAddress = options.fromAddress;
    this.#replyTo = options.replyTo;
    this.#timeoutMs = options.timeoutMs ?? 10_000;
    this.#fetch = options.fetchImpl ?? fetch;
  }

  #headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      authorization: `Bearer ${this.#apiKey}`,
    };
  }

  /**
   * Verifies the API key against Resend's domains endpoint. This proves the
   * credential and the connection, not that a sender domain is verified or
   * that a message can be delivered; the domains response itself is never
   * surfaced to callers.
   */
  async verify(): Promise<ResendVerifyResult> {
    try {
      const response = await this.#fetch(`${apiOrigin(this.#endpoint)}/domains`, {
        method: 'GET',
        headers: this.#headers(),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      if (!response.ok) {
        return { ok: false, code: emailFailureCodeForStatus(response.status) };
      }
      // The key is accepted. If the payload lists domains, whether any of
      // them is verified tells the operator if the sender identity itself
      // still needs work — connection success alone must not claim that.
      let senderVerified: boolean | undefined;
      try {
        const parsed: unknown = await response.json();
        const data =
          parsed !== null && typeof parsed === 'object'
            ? (parsed as { data?: unknown }).data
            : undefined;
        if (Array.isArray(data)) {
          senderVerified = data.some((entry) => {
            const status =
              entry !== null && typeof entry === 'object'
                ? (entry as { status?: unknown }).status
                : undefined;
            return status === 'verified';
          });
        }
      } catch {
        senderVerified = undefined;
      }
      return senderVerified === undefined ? { ok: true } : { ok: true, senderVerified };
    } catch (error) {
      return { ok: false, code: failureCodeFor(error) };
    }
  }

  async send(message: EmailMessage): Promise<EmailSendReceipt> {
    let response: Response;
    try {
      response = await this.#fetch(this.#endpoint, {
        method: 'POST',
        headers: this.#headers(),
        body: JSON.stringify({
          from: `${this.#fromName} <${this.#fromAddress}>`,
          to: [message.to],
          subject: message.subject,
          text: message.body,
          ...(this.#replyTo !== undefined ? { reply_to: this.#replyTo } : {}),
        }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      throw new EmailTransportError(failureCodeFor(error));
    }

    if (!response.ok) {
      throw new EmailTransportError(emailFailureCodeForStatus(response.status));
    }

    let providerMessageRef: string | undefined;
    try {
      const parsed: unknown = await response.json();
      if (parsed !== null && typeof parsed === 'object') {
        const id = (parsed as { id?: unknown }).id;
        if (typeof id === 'string' && id.length > 0) providerMessageRef = id;
      }
    } catch {
      // A 2xx without a parseable reference is still an accepted send.
    }

    return {
      template: message.template,
      to: message.to,
      bodyFingerprint: fingerprint(message.body),
      delivered: true,
      transport: 'resend',
      ...(providerMessageRef !== undefined ? { providerMessageRef } : {}),
    };
  }
}

/**
 * The sender every application email flows through.
 *
 * Composition: template-enablement check → provider resolution → delegate
 * send → delivery-log row. Invariants:
 *
 * - A disabled optional template is NOT_SENT and the delegate is never
 *   called. Mandatory templates cannot be disabled (the admin service
 *   refuses), so this branch only fires for future optional templates.
 * - Provider acceptance is logged as ACCEPTED; it is never upgraded to
 *   "delivered to the inbox" — confirmed delivery is a provider-side
 *   concept this table does not claim.
 * - Failures are logged with a sanitized code and then rethrown, preserving
 *   the pre-existing behavior of the HTTP transport (callers already handle
 *   a rejected send). Retries: exactly one attempt — no retry loop exists in
 *   any transport today, so `retryCount` is honestly 0.
 * - Log rows never contain a body, a token or a full recipient address.
 * - A failure to write the log row never changes the send outcome.
 */

import { Inject, Injectable } from '@nestjs/common';
import {
  EmailTransportError,
  fingerprint,
  type EmailMessage,
  type EmailSender,
  type EmailSendReceipt,
} from '@truevine/messaging';

import { EmailProviderResolverService, type ResolvedEmailSender } from './email-provider-resolver.service.js';
import type { EmailDeliveryLogInput, EmailProviderStore } from './email-providers.store.js';
import { EMAIL_PROVIDER_STORE } from './tokens.js';

export function maskRecipient(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.slice(0, 1)}***@${domain}`;
}

function failureCodeFor(error: unknown): string {
  if (error instanceof EmailTransportError) return error.code;
  if (error instanceof Error && /status \d{3}/.test(error.message)) {
    const match = /status (\d{3})/.exec(error.message);
    if (match) return `PROVIDER_STATUS_${match[1]}`;
  }
  return 'PROVIDER_ERROR';
}

@Injectable()
export class RecordingEmailSender implements EmailSender {
  constructor(
    @Inject(EmailProviderResolverService) private readonly resolver: EmailProviderResolverService,
    @Inject(EMAIL_PROVIDER_STORE) private readonly store: EmailProviderStore,
  ) {}

  async send(message: EmailMessage): Promise<EmailSendReceipt> {
    const settings = await this.store.listTemplateSettings().catch(() => ({}) as Readonly<Record<string, boolean>>);

    if (settings[message.template] === false) {
      await this.insertQuietly({
        providerConfigurationId: null,
        providerKey: 'NONE',
        providerLabel: 'Template disabled',
        environment: this.resolver.runtimeEnvironment(),
        workflow: message.template,
        recipientMasked: maskRecipient(message.to),
        status: 'NOT_SENT',
        transport: 'NONE',
        retryCount: 0,
        providerMessageRef: null,
        failureReason: 'TEMPLATE_DISABLED',
      });
      return {
        template: message.template,
        to: message.to,
        bodyFingerprint: fingerprint(message.body),
        delivered: false,
        transport: 'none',
      };
    }

    const resolved = await this.resolver.resolve();

    let receipt: EmailSendReceipt;
    try {
      receipt = await resolved.sender.send(message);
    } catch (error) {
      await this.insertQuietly({
        ...this.logBase(resolved, message),
        status: 'FAILED',
        transport: resolved.transportLabel,
        failureReason: failureCodeFor(error),
        providerMessageRef: null,
      });
      throw error;
    }

    await this.insertQuietly({
      ...this.logBase(resolved, message),
      status: receipt.delivered ? 'ACCEPTED' : 'NOT_SENT',
      transport: receipt.delivered ? resolved.transportLabel : receipt.transport.toUpperCase(),
      providerMessageRef: receipt.providerMessageRef ?? null,
      failureReason: null,
    });
    return receipt;
  }

  private logBase(resolved: ResolvedEmailSender, message: EmailMessage): Omit<EmailDeliveryLogInput, 'status' | 'transport' | 'providerMessageRef' | 'failureReason'> {
    return {
      providerConfigurationId: resolved.providerConfigurationId,
      providerKey: resolved.providerKey,
      providerLabel: resolved.label,
      environment: resolved.environment,
      workflow: message.template,
      recipientMasked: maskRecipient(message.to),
      retryCount: 0,
    };
  }

  private async insertQuietly(input: EmailDeliveryLogInput): Promise<void> {
    try {
      await this.store.insertDeliveryLog(input);
    } catch {
      // Logging must never change whether mail was sent.
    }
  }
}

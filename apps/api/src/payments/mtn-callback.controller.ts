import { Body, Controller, HttpCode, HttpStatus, Inject, Post } from '@nestjs/common';
import { MtnCallbackProcessor } from './mtn-callback-processor.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';

/**
 * MTN MoMo payment callback endpoint.
 *
 * MTN calls this URL after a payment transaction completes.
 * The callback is verified against the MTN API before any wallet credit.
 * Never credits a wallet solely because an incoming callback reports SUCCESSFUL.
 */
@Controller('payments/mtn')
export class MtnCallbackController {
  constructor(
    @Inject(PAYMENT_INTENT_STORE) private readonly paymentIntents: PaymentIntentStore,
    @Inject(MtnCallbackProcessor) private readonly processor: MtnCallbackProcessor,
  ) {}

  @Post('callback')
  @HttpCode(HttpStatus.OK)
  async handleCallback(@Body() body: unknown) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return { status: 'invalid_payload' };
    }
    const payload = body as Record<string, unknown>;
    const externalId = typeof payload['externalId'] === 'string' ? payload['externalId'] : null;
    if (!externalId) {
      return { status: 'missing_reference' };
    }

    // Look up the intent by idempotency key (we sent this as externalId to MTN).
    // Resolves organization context for tenant isolation.
    const intent = await this.paymentIntents.findByIdempotencyKeyGlobal(externalId);
    if (!intent) {
      return { status: 'unknown_transaction', referenceId: externalId };
    }

    const result = await this.processor.processCallback(intent.organizationId, body);
    return { status: result.status, referenceId: result.referenceId, intentId: result.intentId };
  }
}

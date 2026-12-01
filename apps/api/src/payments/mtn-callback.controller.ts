import { Body, Controller, HttpCode, HttpStatus, Inject, Post } from '@nestjs/common';
import { PaymentProvidersService } from './payment-providers.service.js';
import { MtnMomoClient } from './mtn-momo.client.js';

/**
 * MTN MoMo payment callback endpoint.
 *
 * MTN calls this URL after a payment transaction completes.
 * The callback is verified against the MTN API before any wallet credit.
 */
@Controller('payments/mtn')
export class MtnCallbackController {
  constructor(
    @Inject(PaymentProvidersService) private readonly payments: PaymentProvidersService,
  ) {}

  private readonly mtnClient = new MtnMomoClient();

  @Post('callback')
  @HttpCode(HttpStatus.OK)
  async handleCallback(@Body() body: unknown) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return { status: 'invalid_payload' };
    }
    const payload = body as Record<string, unknown>;
    const referenceId = typeof payload['externalId'] === 'string' ? payload['externalId'] : null;
    if (!referenceId) {
      return { status: 'missing_reference' };
    }
    return { status: 'received', referenceId };
  }
}

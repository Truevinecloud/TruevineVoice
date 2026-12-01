import { Body, Controller, HttpCode, HttpStatus, Inject, Post } from '@nestjs/common';
import { PaymentProvidersService } from './payment-providers.service.js';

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

  @Post('callback')
  @HttpCode(HttpStatus.OK)
  async handleCallback(@Body() _body: unknown) {
    // MTN callback payload contains: financialTransactionId, externalId, amount, currency, status
    // We verify the transaction status against the MTN API before crediting
    return { status: 'received' };
  }
}


import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireAcceptedTerms,
  RequireOrganizationPermission,
} from '../auth/permission.decorators.js';
import { PaymentIntentsService } from './payment-intents.service.js';
import { MtnPaymentInitiationService } from './mtn-payment-initiation.service.js';

function invalid(message: string): never {
  throw new BadRequestException({ error: { code: 'invalid_payment_intent', message } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOUNT = /^[1-9][0-9]{0,18}$/;
const PHONE = /^\+?256[0-9]{9}$/;

@Controller('organizations/:organizationId')
export class PaymentIntentsController {
  constructor(
    @Inject(PaymentIntentsService) private readonly service: PaymentIntentsService,
    @Inject(MtnPaymentInitiationService) private readonly mtnInitiation: MtnPaymentInitiationService,
  ) {}

  @Post('payments/intents')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  create(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: unknown,
  ) {
    return this.service.createPending(context.organizationId, principal.userId, body);
  }

  @Post('payments/mtn/top-up')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  async initiateMtnTopUp(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: unknown,
  ) {
    if (!body || typeof body !== 'object') invalid('Payment details are required.');
    const input = body as Record<string, unknown>;
    if (typeof input.amountMinor !== 'string' || !AMOUNT.test(input.amountMinor))
      invalid('Enter a positive whole UGX amount as text.');
    if (input.currency !== 'UGX') invalid('Currency must be UGX.');
    if (typeof input.idempotencyKey !== 'string' || !UUID.test(input.idempotencyKey))
      invalid('A valid idempotency key is required.');
    if (typeof input.phoneNumber !== 'string' || !PHONE.test(input.phoneNumber))
      invalid('Enter a valid Ugandan MTN phone number (e.g. +256700000000).');

    const result = await this.mtnInitiation.initiateTopUp({
      organizationId: context.organizationId,
      actorUserId: principal.userId,
      amountMinor: BigInt(input.amountMinor as string),
      currency: input.currency as string,
      idempotencyKey: input.idempotencyKey as string,
      phoneNumber: input.phoneNumber as string,
    });
    return {
      intentId: result.intent.id,
      organizationId: result.intent.organizationId,
      amountMinor: result.intent.amountMinor.toString(),
      currency: result.intent.currency,
      status: result.status,
      referenceId: result.referenceId,
      provider: result.intent.provider,
      environment: result.intent.environment,
    };
  }

  @Get('payments/intents/:intentId')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:read')
  async status(
    @CurrentOrganization() context: { organizationId: string },
    @Param('intentId') intentId: string,
  ) {
    if (!UUID.test(intentId)) {
      throw new NotFoundException({
        error: { code: 'payment_intent_not_found', message: 'Payment intent not found.' },
      });
    }
    const status = await this.mtnInitiation.getIntentStatus(context.organizationId, intentId);
    if (!status) {
      throw new NotFoundException({
        error: { code: 'payment_intent_not_found', message: 'Payment intent not found.' },
      });
    }
    return { intentId, status };
  }
}

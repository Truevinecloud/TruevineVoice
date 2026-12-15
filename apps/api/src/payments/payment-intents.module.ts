import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { PaymentIntentsController } from './payment-intents.controller.js';
import { PaymentIntentsService } from './payment-intents.service.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';
import { PrismaPaymentIntentStore } from './prisma-payment-intents.store.js';
import { BillingModule } from '../billing/billing.module.js';
import { PaymentProvidersModule } from './payment-providers.module.js';
import { MtnPaymentInitiationService } from './mtn-payment-initiation.service.js';
import { MtnCallbackProcessor } from './mtn-callback-processor.js';
import { MtnReconciliationWorker } from './mtn-reconciliation.worker.js';
import { MtnCallbackController } from './mtn-callback.controller.js';
import {
  DisabledMtnCallbackAuthenticator,
  MTN_CALLBACK_AUTHENTICATOR,
} from './mtn-callback-auth.js';

@Module({
  imports: [AuthModule, InfrastructureModule, BillingModule, PaymentProvidersModule],
  controllers: [PaymentIntentsController, MtnCallbackController],
  providers: [
    PaymentIntentsService,
    { provide: PAYMENT_INTENT_STORE, useClass: PrismaPaymentIntentStore },
    MtnPaymentInitiationService,
    MtnCallbackProcessor,
    MtnReconciliationWorker,
    {
      provide: MTN_CALLBACK_AUTHENTICATOR,
      useClass: DisabledMtnCallbackAuthenticator,
    },
  ],
  exports: [MtnCallbackProcessor, MtnReconciliationWorker],
})
export class PaymentIntentsModule {}

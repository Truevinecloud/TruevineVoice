import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { AesPaymentCredentialCipher, type CredentialCipher } from './credential-cipher.js';
import { PaymentProvidersController } from './payment-providers.controller.js';
import { PaymentProvidersService } from './payment-providers.service.js';
import { MtnMomoClient } from './mtn-momo.client.js';
import { PrismaPaymentProviderStore } from './prisma-payment-providers.store.js';
import { PAYMENT_CREDENTIAL_CIPHER, PAYMENT_PROVIDER_STORE } from './tokens.js';

@Module({
  imports: [AuthModule, InfrastructureModule],
  controllers: [PaymentProvidersController],
  providers: [
    PaymentProvidersService,
    MtnMomoClient,
    { provide: PAYMENT_PROVIDER_STORE, useClass: PrismaPaymentProviderStore },
    {
      provide: PAYMENT_CREDENTIAL_CIPHER,
      useFactory: (config: ApiConfig): CredentialCipher =>
        new AesPaymentCredentialCipher(config.paymentCredentialEncryptionKey),
      inject: [APP_CONFIG],
    },
  ],
  exports: [PAYMENT_PROVIDER_STORE, PAYMENT_CREDENTIAL_CIPHER, MtnMomoClient, PaymentProvidersService],
})
export class PaymentProvidersModule {}

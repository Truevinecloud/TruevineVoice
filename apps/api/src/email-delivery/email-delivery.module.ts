/**
 * Email delivery module: database-managed provider resolution plus the
 * recording sender the application sends through.
 *
 * Deliberately does NOT import AuthModule: AuthModule imports this module
 * for its `EMAIL_SENDER`. The admin email-providers module imports both.
 */

import { Module } from '@nestjs/common';

import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { AesEmailCredentialCipher, type EmailCredentialCipher } from './email-credential-cipher.js';
import { EmailProviderResolverService } from './email-provider-resolver.service.js';
import { PrismaEmailProviderStore } from './prisma-email-providers.store.js';
import { RecordingEmailSender } from './recording-email-sender.js';
import { EMAIL_CREDENTIAL_CIPHER, EMAIL_DELIVERY_SENDER, EMAIL_PROVIDER_STORE } from './tokens.js';

@Module({
  imports: [InfrastructureModule],
  providers: [
    EmailProviderResolverService,
    RecordingEmailSender,
    { provide: EMAIL_PROVIDER_STORE, useClass: PrismaEmailProviderStore },
    {
      provide: EMAIL_CREDENTIAL_CIPHER,
      useFactory: (config: ApiConfig): EmailCredentialCipher =>
        new AesEmailCredentialCipher(config.emailCredentialEncryptionKey),
      inject: [APP_CONFIG],
    },
    { provide: EMAIL_DELIVERY_SENDER, useExisting: RecordingEmailSender },
  ],
  exports: [
    EMAIL_PROVIDER_STORE,
    EMAIL_CREDENTIAL_CIPHER,
    EMAIL_DELIVERY_SENDER,
    EmailProviderResolverService,
    RecordingEmailSender,
  ],
})
export class EmailDeliveryModule {}

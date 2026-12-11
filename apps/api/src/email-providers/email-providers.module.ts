import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { EmailDeliveryModule } from '../email-delivery/email-delivery.module.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { EmailProvidersController } from './email-providers.controller.js';
import { EmailProvidersService } from './email-providers.service.js';

/**
 * Super Admin email-provider management.
 *
 * Imports AuthModule for the guards/decorators and EmailDeliveryModule for
 * the store, cipher and resolver. EmailDeliveryModule deliberately does not
 * import AuthModule, so this direction introduces no cycle:
 * AuthModule -> EmailDeliveryModule <- EmailProvidersModule -> AuthModule.
 */
@Module({
  imports: [AuthModule, InfrastructureModule, EmailDeliveryModule],
  controllers: [EmailProvidersController],
  providers: [EmailProvidersService],
  exports: [EmailProvidersService],
})
export class EmailProvidersModule {}

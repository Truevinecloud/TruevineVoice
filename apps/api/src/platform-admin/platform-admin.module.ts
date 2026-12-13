import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { SensitiveActionRateLimitGuard } from '../auth/sensitive-action-rate-limit.guard.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { PlatformAdminController } from './platform-admin.controller.js';
import { PlatformAdminService } from './platform-admin.service.js';
import { PrismaPlatformAdminStore } from './prisma-platform-admin.store.js';
import { PlatformAdminInvitationController } from './platform-admin-invitation.controller.js';
import { PLATFORM_ADMIN_STORE } from './tokens.js';
import { PLATFORM_CUSTOMER_USER_STORE } from './tokens.js';
import { PrismaPlatformCustomerUserStore } from './platform-user.store.js';

@Module({
  imports: [AuthModule, InfrastructureModule],
  controllers: [PlatformAdminController, PlatformAdminInvitationController],
  providers: [
    PlatformAdminService,
    SensitiveActionRateLimitGuard,
    { provide: PLATFORM_ADMIN_STORE, useClass: PrismaPlatformAdminStore },
    { provide: PLATFORM_CUSTOMER_USER_STORE, useClass: PrismaPlatformCustomerUserStore },
  ],
})
export class PlatformAdminModule {}

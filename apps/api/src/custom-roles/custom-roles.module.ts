import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { PrismaCustomRoleStore } from '../auth/prisma-custom-role.store.js';
import { CustomRolesController } from './custom-roles.controller.js';
import { CustomRoleService } from './custom-role.service.js';
import { CUSTOM_ROLE_STORE } from './tokens.js';

@Module({
  imports: [AuthModule],
  controllers: [CustomRolesController],
  providers: [
    CustomRoleService,
    { provide: CUSTOM_ROLE_STORE, useClass: PrismaCustomRoleStore },
  ],
  exports: [CustomRoleService],
})
export class CustomRolesModule {}
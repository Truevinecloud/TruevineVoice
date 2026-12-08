import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { PlatformGuard } from '../auth/organization.guard.js';
import { SensitiveActionRateLimitGuard } from '../auth/sensitive-action-rate-limit.guard.js';
import { CurrentPrincipal, RequirePlatformPermission } from '../auth/permission.decorators.js';
import type { Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { PlatformAdminService } from './platform-admin.service.js';

@Controller('platform/admin')
export class PlatformAdminController {
  constructor(@Inject(PlatformAdminService) private readonly admin: PlatformAdminService) {}

  @Get('me')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  operatorContext(@CurrentPrincipal() principal: Principal) {
    return this.admin.operatorContext(principal.platformRole);
  }

  @Get('users')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  searchUsers(@Query('query') query: string | undefined, @CurrentPrincipal() principal: Principal) {
    return this.admin.searchUsers(principal.userId, query);
  }
  @Get('roles')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  listRoles(@CurrentPrincipal() principal: Principal) {
    return this.admin.listAssignments(principal.userId);
  }

  @Post('roles')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  grantRole(
    @Body()
    body: {
      readonly userId?: unknown;
      readonly role?: unknown;
      readonly reason?: { readonly reasonCode?: unknown; readonly justification?: unknown };
      readonly reasonCode?: unknown;
      readonly justification?: unknown;
    },
    @CurrentPrincipal() principal: Principal,
  ) {
    const reason = body.reason ?? { reasonCode: body.reasonCode, justification: body.justification };
    return this.admin.grantRole(principal.userId, body.userId, body.role, reason);
  }

  @Post('roles/:userId/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  revokeRole(
    @Param('userId') userId: string,
    @Body()
    body: {
      readonly reason?: { readonly reasonCode?: unknown; readonly justification?: unknown };
      readonly reasonCode?: unknown;
      readonly justification?: unknown;
    },
    @CurrentPrincipal() principal: Principal,
  ) {
    const reason = body.reason ?? { reasonCode: body.reasonCode, justification: body.justification };
    return this.admin.revokeRole(principal.userId, userId, reason);
  }

  @Post('users/:userId/suspend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  suspendUser(
    @Param('userId') userId: string,
    @Body()
    body: {
      readonly reason?: { readonly reasonCode?: unknown; readonly justification?: unknown };
      readonly reasonCode?: unknown;
      readonly justification?: unknown;
    },
    @CurrentPrincipal() principal: Principal,
  ) {
    const reason = body?.reason ?? { reasonCode: body?.reasonCode, justification: body?.justification };
    return this.admin.setUserSuspended(principal.userId, userId, true, reason);
  }

  @Post('users/:userId/reactivate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  reactivateUser(
    @Param('userId') userId: string,
    @Body()
    body: {
      readonly reason?: { readonly reasonCode?: unknown; readonly justification?: unknown };
      readonly reasonCode?: unknown;
      readonly justification?: unknown;
    },
    @CurrentPrincipal() principal: Principal,
  ) {
    const reason = body?.reason ?? { reasonCode: body?.reasonCode, justification: body?.justification };
    return this.admin.setUserSuspended(principal.userId, userId, false, reason);
  }
}

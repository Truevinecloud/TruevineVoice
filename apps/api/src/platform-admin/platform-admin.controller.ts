import {
  Body,
  Controller,
  Patch,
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

  @Patch('users/:userId')
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  updateAdministrator(
    @Param('userId') userId: string,
    @Body() body: Record<string, unknown>,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.admin.updateAdministrator(principal.userId, userId, body);
  }

  @Post('users/:userId/sessions/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  revokeAdministratorSessions(
    @Param('userId') userId: string,
    @Body() body: Record<string, unknown>,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.admin.revokeAdministratorSessions(principal.userId, userId, body.reason);
  }

  @Get('customer-users')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  customerUsers(@Query('query') query: string | undefined, @Query('status') status: string | undefined) {
    return this.admin.listCustomerUsers(query, status);
  }

  @Get('customer-organizations')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  customerOrganizations(@Query('query') query: string | undefined) {
    return this.admin.listCustomerOrganizations(query);
  }

  @Get('customer-users/:userId')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  customerUser(@Param('userId') userId: string) {
    return this.admin.customerUser(userId);
  }

  @Patch('customer-users/:userId')
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  updateCustomerUser(
    @Param('userId') userId: string,
    @Body() body: Record<string, unknown>,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.admin.updateCustomerUser(principal.userId, userId, body);
  }

  @Post('customer-users/:userId/suspend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  suspendCustomerUser(@Param('userId') userId: string, @Body() body: Record<string, unknown>, @CurrentPrincipal() principal: Principal) {
    return this.admin.setCustomerUserSuspended(principal.userId, userId, true, body.reason);
  }

  @Post('customer-users/:userId/reactivate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  reactivateCustomerUser(@Param('userId') userId: string, @Body() body: Record<string, unknown>, @CurrentPrincipal() principal: Principal) {
    return this.admin.setCustomerUserSuspended(principal.userId, userId, false, body.reason);
  }

  @Post('customer-users/:userId/sessions/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  revokeCustomerSessions(@Param('userId') userId: string, @Body() body: Record<string, unknown>, @CurrentPrincipal() principal: Principal) {
    return this.admin.revokeCustomerSessions(principal.userId, userId, body.reason);
  }

  @Post('customer-users/:userId/password-reset')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  resetCustomerPassword(@Param('userId') userId: string, @CurrentPrincipal() principal: Principal) {
    return this.admin.resetCustomerPassword(principal.userId, userId);
  }

  @Post('customer-users/:userId/resend-verification')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  resendCustomerVerification(@Param('userId') userId: string, @CurrentPrincipal() principal: Principal) {
    return this.admin.resendCustomerVerification(principal.userId, userId);
  }

  @Post('customer-users/invite')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  inviteCustomerUser(@Body() body: Record<string, unknown>, @CurrentPrincipal() principal: Principal) {
    return this.admin.inviteCustomerUser(principal.userId, body);
  }

  @Get('invitations')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  listPlatformInvitations() {
    return this.admin.listPlatformInvitations();
  }

  @Post('invitations')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  invitePlatformAdministrator(@Body() body: Record<string, unknown>, @CurrentPrincipal() principal: Principal) {
    return this.admin.invitePlatformAdministrator(principal.userId, body);
  }

  @Post('invitations/:invitationId/resend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  resendPlatformInvitation(@Param('invitationId') invitationId: string, @CurrentPrincipal() principal: Principal) {
    return this.admin.resendPlatformInvitation(principal.userId, invitationId);
  }

  @Post('invitations/:invitationId/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  revokePlatformInvitation(
    @Param('invitationId') invitationId: string,
    @Body() body: Record<string, unknown>,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.admin.revokePlatformInvitation(principal.userId, invitationId, body.reason);
  }

  @Post('customer-users/:userId/memberships/:organizationId/role')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  changeCustomerMembership(
    @Param('userId') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() body: Record<string, unknown>,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.admin.changeCustomerMembership(principal.userId, organizationId, userId, body.role, body.reason);
  }

  @Post('customer-users/:userId/memberships/:organizationId/remove')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:admin:manage')
  removeCustomerMembership(
    @Param('userId') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() body: Record<string, unknown>,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.admin.removeCustomerMembership(principal.userId, organizationId, userId, body.reason);
  }

  @Get('role-catalog')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:admin:manage')
  roleCatalog() {
    return this.admin.roleCatalog();
  }
}

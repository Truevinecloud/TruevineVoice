import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Patch,
  Query,
  Optional,
  Headers,
  UseGuards,
} from '@nestjs/common';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { PlatformGuard } from '../auth/organization.guard.js';
import { SensitiveActionRateLimitGuard } from '../auth/sensitive-action-rate-limit.guard.js';
import { CurrentPrincipal, RequirePlatformPermission } from '../auth/permission.decorators.js';
import type { Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { OperationsService } from './operations.service.js';
import { OrganizationOnboardingService } from './organization-onboarding.service.js';

@Controller('platform/operations')
export class OperationsController {
  constructor(
    @Inject(OperationsService) private readonly operations: OperationsService,
    @Optional()
    @Inject(OrganizationOnboardingService)
    private readonly onboarding?: OrganizationOnboardingService,
  ) {}

  @Post('organizations/onboard')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:onboard')
  onboardOrganization(
    @Body() body: Record<string, unknown>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentPrincipal() principal: Principal,
  ) {
    if (!this.onboarding) throw new Error('Organization onboarding is unavailable.');
    return this.onboarding.create(principal.userId, {
      organizationName: body.organizationName as string,
      businessEmail: body.businessEmail,
      businessPhone: body.businessPhone as string | undefined,
      country: body.country as string | undefined,
      address: body.address as string | undefined,
      ownerEmail: body.ownerEmail,
      ownerFirstName: body.ownerFirstName as string | undefined,
      ownerLastName: body.ownerLastName as string | undefined,
      ownerPhone: body.ownerPhone as string | undefined,
      existingUserId: body.existingUserId as string | undefined,
      billingName: body.billingName as string,
      billingEmail: body.billingEmail,
      billingAddress: body.billingAddress as string,
      currency: body.currency as 'UGX',
      idempotencyKey: idempotencyKey ?? '',
    });
  }

  @Patch('organizations/:organizationId')
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:update')
  updateOrganization(
    @Param('organizationId') organizationId: string,
    @Body() body: Record<string, unknown>,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.operations.updateOrganization(organizationId, principal.userId, body);
  }

  @Get('invitations')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:tenant:read')
  listPlatformInvitations(@Query('organizationId') organizationId?: string) {
    if (!this.onboarding) throw new Error('Organization onboarding is unavailable.');
    return this.onboarding.listInvitations(organizationId);
  }

  @Get('owner-candidates')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:tenant:onboard')
  findOwnerCandidates(@Query('email') email: string | undefined) {
    if (!this.onboarding) throw new Error('Organization onboarding is unavailable.');
    return this.onboarding.findOwnerCandidates(email ?? '');
  }

  @Post('invitations/:organizationId/:invitationId/revoke')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:onboard')
  revokePlatformInvitation(
    @Param('organizationId') organizationId: string,
    @Param('invitationId') invitationId: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    if (!this.onboarding) throw new Error('Organization onboarding is unavailable.');
    return this.onboarding.revokeInvitation(organizationId, invitationId, principal.userId);
  }

  @Post('invitations/:organizationId/:invitationId/resend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:onboard')
  resendPlatformInvitation(
    @Param('organizationId') organizationId: string,
    @Param('invitationId') invitationId: string,
    @CurrentPrincipal() principal: Principal,
  ) {
    if (!this.onboarding) throw new Error('Organization onboarding is unavailable.');
    return this.onboarding.resendInvitation(organizationId, invitationId, principal.userId);
  }

  @Get('me')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:operations:read')
  operatorContext(@CurrentPrincipal() principal: Principal) {
    return this.operations.operatorContext(principal.platformRole);
  }

  @Get('organizations')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:tenant:read')
  listOrganizations() {
    return this.operations.listOrganizations();
  }

  @Get('campaigns')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:operations:read')
  listCampaigns() {
    return this.operations.listCampaigns();
  }

  @Get('health')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:operations:read')
  health() {
    return this.operations.healthReport();
  }

  @Get('metrics')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:operations:read')
  metrics() {
    return this.operations.metrics();
  }

  @Get('pilot-metrics/report')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:operations:read')
  pilotMetricsReport(@Query() query: unknown) {
    return this.operations.pilotMetricsReport(query);
  }

  @Post('organizations/:organizationId/suspend')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:suspend')
  suspendOrganization(
    @Param('organizationId') organizationId: string,
    @Body() body: { readonly reasonCode?: unknown; readonly justification?: unknown },
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.operations.setOrganizationLifecycle(
      organizationId,
      principal.userId,
      'SUSPENDED',
      body?.reasonCode,
      body?.justification,
    );
  }

  @Post('organizations/:organizationId/reactivate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:suspend')
  reactivateOrganization(
    @Param('organizationId') organizationId: string,
    @Body() body: { readonly reasonCode?: unknown; readonly justification?: unknown },
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.operations.setOrganizationLifecycle(
      organizationId,
      principal.userId,
      'ACTIVE',
      body?.reasonCode,
      body?.justification,
    );
  }

  @Post('organizations/:organizationId/archive')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:archive')
  archiveOrganization(
    @Param('organizationId') organizationId: string,
    @Body() body: { readonly reasonCode?: unknown; readonly justification?: unknown },
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.operations.setOrganizationLifecycle(
      organizationId,
      principal.userId,
      'ARCHIVED',
      body?.reasonCode,
      body?.justification,
    );
  }

  @Post('organizations/:organizationId/restore')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:tenant:archive')
  restoreOrganization(
    @Param('organizationId') organizationId: string,
    @Body()
    body: {
      readonly status?: unknown;
      readonly reasonCode?: unknown;
      readonly justification?: unknown;
    },
    @CurrentPrincipal() principal: Principal,
  ) {
    const status = body?.status === 'PENDING_ACTIVATION' ? 'PENDING_ACTIVATION' : 'SUSPENDED';
    return this.operations.setOrganizationLifecycle(
      organizationId,
      principal.userId,
      status,
      body?.reasonCode,
      body?.justification,
    );
  }

  @Post('organizations/:organizationId/campaigns/:campaignId/emergency-stop')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, SensitiveActionRateLimitGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:operations:write')
  emergencyStop(
    @Param('organizationId') organizationId: string,
    @Param('campaignId') campaignId: string,
    @Body() body: { readonly reasonCode?: unknown; readonly justification?: unknown },
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.operations.emergencyStop(
      organizationId,
      campaignId,
      principal.userId,
      body.reasonCode,
      body.justification,
    );
  }
}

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
import { OperationsService } from './operations.service.js';

@Controller('platform/operations')
export class OperationsController {
  constructor(@Inject(OperationsService) private readonly operations: OperationsService) {}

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
    return this.operations.setOrganizationSuspended(
      organizationId,
      principal.userId,
      true,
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
    return this.operations.setOrganizationSuspended(
      organizationId,
      principal.userId,
      false,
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

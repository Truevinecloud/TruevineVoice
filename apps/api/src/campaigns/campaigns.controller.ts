/**
 * Campaigns under an organization.
 *
 * Every route declares the permission it needs with
 * `@RequireOrganizationPermission`. That declaration is what the guard reads;
 * there is no inline permission check anywhere in this controller, because an
 * inline check is one somebody forgets to update when the route changes.
 *
 * The organization id always comes from the path and is never read from a body
 * or query field. The guard has already proved the caller holds a membership in
 * it before any handler runs.
 *
 * RBAC-003: `CAMPAIGN_MANAGER` reaches every route below through
 * `campaign:read` / `campaign:create` / `campaign:update` / `campaign:delete`.
 * Every other organization role is refused by the guard, not by a check in a
 * handler.
 */

import {
  Body,
  ConflictException,
  Headers,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireAcceptedTerms,
  RequireOrganizationPermission,
} from '../auth/permission.decorators.js';
import { SessionGuard } from '../auth/session.guard.js';

import {
  CampaignsService,
  type CampaignPreflightView,
  type CampaignStatusReport,
  type CampaignView,
} from './campaigns.service.js';

import { CampaignActivationService, type ActivationResult } from './campaign-activation.service.js';

/**
 * Guards applied to every campaign-scoped route.
 *
 * `CsrfGuard` is part of this list, not an afterthought. Without it every
 * mutation below - create, rename, status change, delete - is forgeable from a
 * same-site context, because the session cookie alone is the credential.
 */
const Protected = [SessionGuard, OrganizationGuard, CsrfGuard];

@Controller()
export class CampaignsController {
  constructor(
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
    @Inject(CampaignActivationService) private readonly activation: CampaignActivationService,
  ) {}

  /** `GET /organizations/:organizationId/campaigns` */
  @Get('organizations/:organizationId/campaigns')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:read')
  async list(
    @CurrentOrganization() context: { organizationId: string },
  ): Promise<readonly CampaignView[]> {
    return this.campaigns.list(context.organizationId);
  }

  /** `GET /organizations/:organizationId/reports/campaign-status` */
  @Get('organizations/:organizationId/reports/campaign-status')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('reporting:read')
  async statusReport(
    @CurrentOrganization() context: { organizationId: string },
  ): Promise<CampaignStatusReport> {
    return this.campaigns.statusReport(context.organizationId);
  }

  /** `POST /organizations/:organizationId/campaigns` */
  @Post('organizations/:organizationId/campaigns')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:create')
  async create(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body()
    body: {
      readonly name?: unknown;
      readonly audioAssetId?: unknown;
      readonly scheduledAt?: unknown;
      readonly retryMaxAttempts?: unknown;
      readonly retryDelayMinutes?: unknown;
      readonly audienceGroupIds?: unknown;
    },
  ): Promise<CampaignView> {
    return this.campaigns.create(
      context.organizationId,
      principal.userId,
      body.name,
      body.audioAssetId,
      {
        scheduledAt: body.scheduledAt,
        retryMaxAttempts: body.retryMaxAttempts,
        retryDelayMinutes: body.retryDelayMinutes,
        audienceGroupIds: body.audienceGroupIds,
      },
    );
  }

  /** `GET /organizations/:organizationId/campaigns/:campaignId` */
  @Get('organizations/:organizationId/campaigns/:campaignId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:read')
  async get(
    @CurrentOrganization() context: { organizationId: string },
    @Param('campaignId') campaignId: string,
  ): Promise<CampaignView> {
    return this.campaigns.get(context.organizationId, campaignId);
  }

  /** `PATCH /organizations/:organizationId/campaigns/:campaignId` */
  @Patch('organizations/:organizationId/campaigns/:campaignId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:update')
  async update(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('campaignId') campaignId: string,
    @Body()
    body: {
      readonly name?: unknown;
      readonly status?: unknown;
      readonly audioAssetId?: unknown;
      readonly scheduledAt?: unknown;
      readonly retryMaxAttempts?: unknown;
      readonly retryDelayMinutes?: unknown;
      readonly audienceGroupIds?: unknown;
    },
  ): Promise<CampaignView> {
    return this.campaigns.update(context.organizationId, principal.userId, campaignId, {
      name: body.name,
      status: body.status,
      audioAssetId: body.audioAssetId,
      scheduledAt: body.scheduledAt,
      retryMaxAttempts: body.retryMaxAttempts,
      retryDelayMinutes: body.retryDelayMinutes,
      audienceGroupIds: body.audienceGroupIds,
    });
  }

  /** `POST /organizations/:organizationId/campaigns/:campaignId/preflight` */
  @Post('organizations/:organizationId/campaigns/:campaignId/preflight')
  @HttpCode(HttpStatus.OK)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:update')
  preflight(
    @CurrentOrganization() context: { organizationId: string },
    @Param('campaignId') campaignId: string,
  ): Promise<CampaignPreflightView> {
    return this.campaigns.preflight(context.organizationId, campaignId);
  }

  /** `POST /organizations/:organizationId/campaigns/:campaignId/activate` */
  @Post('organizations/:organizationId/campaigns/:campaignId/activate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:update')
  async activate(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('campaignId') campaignId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body()
    body: {
      readonly status: 'ACTIVE' | 'SCHEDULED';
      readonly scheduledAt?: unknown;
    },
  ): Promise<ActivationResult> {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
      throw new ConflictException({ error: { code: 'idempotency_key_required', message: 'An Idempotency-Key header is required.' } });
    }
    return this.activation.activate(
      context.organizationId,
      principal.userId,
      campaignId,
      {
        status: body.status,
        scheduledAt: body.scheduledAt ? new Date(body.scheduledAt as string) : undefined,
      },
    );
  }

  /** `POST /organizations/:organizationId/campaigns/:campaignId/schedule` */
  @Post('organizations/:organizationId/campaigns/:campaignId/schedule')
  @HttpCode(HttpStatus.OK)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:update')
  async schedule(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('campaignId') campaignId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: { readonly scheduledAt?: unknown },
  ): Promise<ActivationResult> {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
      throw new ConflictException({ error: { code: 'idempotency_key_required', message: 'An Idempotency-Key header is required.' } });
    }
    if (body.scheduledAt === undefined || body.scheduledAt === null || body.scheduledAt === '') {
      throw new ConflictException({ error: { code: 'schedule_required', message: 'A scheduledAt value is required.' } });
    }
    return this.activation.activate(
      context.organizationId,
      principal.userId,
      campaignId,
      { status: 'SCHEDULED', scheduledAt: new Date(body.scheduledAt as string) },
    );
  }

  /** `POST /organizations/:organizationId/campaigns/:campaignId/pause` */
  @Post('organizations/:organizationId/campaigns/:campaignId/pause')
  @HttpCode(HttpStatus.OK)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:update')
  async pause(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('campaignId') campaignId: string,
  ): Promise<CampaignView> {
    return this.campaigns.pause(context.organizationId, principal.userId, campaignId);
  }

  /** `POST /organizations/:organizationId/campaigns/:campaignId/resume` */
  @Post('organizations/:organizationId/campaigns/:campaignId/resume')
  @HttpCode(HttpStatus.OK)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:update')
  async resume(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('campaignId') campaignId: string,
  ): Promise<CampaignView> {
    return this.campaigns.resume(context.organizationId, principal.userId, campaignId);
  }

  /** `POST /organizations/:organizationId/campaigns/:campaignId/cancel` */
  @Post('organizations/:organizationId/campaigns/:campaignId/cancel')
  @HttpCode(HttpStatus.OK)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:update')
  async cancel(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('campaignId') campaignId: string,
  ): Promise<CampaignView> {
    return this.campaigns.cancel(context.organizationId, principal.userId, campaignId);
  }

  /** `DELETE /organizations/:organizationId/campaigns/:campaignId` */
  @Delete('organizations/:organizationId/campaigns/:campaignId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('campaign:delete')
  async remove(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('campaignId') campaignId: string,
  ): Promise<void> {
    await this.campaigns.remove(context.organizationId, principal.userId, campaignId);
  }
}

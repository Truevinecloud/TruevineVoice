/**
 * Admin tariff management API.
 *
 * Tariffs are organization-scoped: only members of the organization can manage
 * its tariffs, and only roles with `billing:*` permissions may mutate them.
 * Platform operators do not manage tenant tariffs.
 */

import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireAcceptedTerms,
  RequireOrganizationPermission,
} from '../auth/permission.decorators.js';
import { VoiceTariffService } from './voice-tariff.service.js';

const Protected = [SessionGuard, OrganizationGuard, CsrfGuard];

@Controller()
export class TariffController {
  constructor(private readonly tariff: VoiceTariffService) {}

  /** `GET /admin/organizations/:organizationId/tariffs` */
  @Get('admin/organizations/:organizationId/tariffs')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:read')
  async listTariffs(
    @CurrentOrganization() context: { organizationId: string },
  ): Promise<{ readonly id: string; readonly name: string; readonly status: string }[]> {
    return this.tariff.listTariffs(context.organizationId);
  }

  /** `POST /admin/organizations/:organizationId/tariffs` */
  @Post('admin/organizations/:organizationId/tariffs')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  async createTariff(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body()
    body: {
      readonly name: string;
      readonly currency: string;
      readonly ratePerSecondMinor: string;
      readonly customerChargeMinor?: string;
      readonly effectiveFrom: string;
      readonly effectiveUntil?: string | null;
      readonly provider: string;
    },
  ): Promise<{ readonly id: string }> {
    return this.tariff.createTariff(context.organizationId, principal.userId, {
      ...body,
      ratePerSecondMinor: BigInt(body.ratePerSecondMinor),
      customerChargeMinor:
        body.customerChargeMinor === undefined
          ? 0n
          : BigInt(body.customerChargeMinor),
      effectiveFrom: new Date(body.effectiveFrom),
      effectiveUntil:
        body.effectiveUntil === undefined || body.effectiveUntil === null
          ? null
          : new Date(body.effectiveUntil),
    });
  }

  /** `PATCH /admin/organizations/:organizationId/tariffs/:tariffId/status` */
  @Patch('admin/organizations/:organizationId/tariffs/:tariffId/status')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  async updateTariffStatus(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('tariffId') tariffId: string,
    @Body()
    body: {
      readonly status: 'APPROVED' | 'REVOKED';
    },
  ): Promise<void> {
    return this.tariff.updateTariffStatus(context.organizationId, tariffId, body.status, principal.userId);
  }
}

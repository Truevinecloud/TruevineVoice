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
  UseGuards,
} from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireAcceptedTerms,
  RequireOrganizationPermission,
} from '../auth/permission.decorators.js';
import { BillingService } from './billing.service.js';

@Controller('organizations/:organizationId')
export class BillingController {
  constructor(@Inject(BillingService) private readonly billingService: BillingService) {}

  @Get('wallet')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('wallet:read')
  wallet(@CurrentOrganization() context: { organizationId: string }) {
    return this.billingService.wallet(context.organizationId);
  }

  @Get('wallet/transactions')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('wallet:read')
  transactions(
    @CurrentOrganization() context: { organizationId: string },
    @Query()
    query: {
      cursor?: string;
      type?: string;
      status?: string;
      from?: string;
      to?: string;
    },
  ) {
    return this.billingService.transactions(context.organizationId, query.cursor, query);
  }

  @Get('wallet/transactions/:transactionId')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('wallet:read')
  transaction(
    @CurrentOrganization() context: { organizationId: string },
    @Param('transactionId') transactionId: string,
  ) {
    return this.billingService.transaction(context.organizationId, transactionId);
  }

  @Get('voice-usage')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:read')
  voiceUsage(
    @CurrentOrganization() context: { organizationId: string },
    @Query() query: { cursor?: string; from?: string; to?: string },
  ) {
    return this.billingService.voiceUsage(context.organizationId, query.cursor, query);
  }

  @Get('billing')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:read')
  billing(@CurrentOrganization() context: { organizationId: string }) {
    return this.billingService.billing(context.organizationId);
  }

  @Patch('billing')
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  save(
    @CurrentOrganization() context: { organizationId: string },
    @Body() body: unknown,
    @CurrentPrincipal() principal: { userId: string },
  ) {
    return this.billingService.saveProfile(context.organizationId, body, principal.userId);
  }

  @Post('wallet/top-ups')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(SessionGuard, OrganizationGuard, CsrfGuard)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  topUp(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: unknown,
  ) {
    return this.billingService.requestTopUp(context.organizationId, principal.userId, body);
  }
}

/**
 * Admin tariff management API.
 *
 * Tariffs are organization-scoped: only members of the organization can manage
 * its tariffs, and only roles with `billing:*` permissions may mutate them.
 *
 * Platform billing administrators holding `platform:billing:read`
 * (`PLATFORM_OWNER` and the platform `BILLING_ADMIN` role) may read any
 * organization's tariffs without holding a customer-organization membership.
 * Platform billing writes still require an organization membership with
 * `billing:update`, so platform authority alone never grants tenant write
 * power. Unauthorized platform roles and customer accounts remain denied.
 */

import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import {
  assertKnownAuditAction,
  canActAsPlatform,
  type OrganizationPermission,
} from '@truevine/auth';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { effectiveOrganizationPermissions } from '../auth/effective-organization-permissions.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireAcceptedTerms,
  RequireOrganizationPermission,
} from '../auth/permission.decorators.js';
import type { Principal } from '../auth/principal.js';
import { mutationAudit } from '../auth/sensitive-audit.js';
import { AUDIT_STORE, ORGANIZATION_STORE, type AuditStore, type OrganizationStore } from '../auth/tokens.js';
import { VoiceTariffService, type ListedTariff } from './voice-tariff.service.js';

const Protected = [SessionGuard, OrganizationGuard, CsrfGuard];

/**
 * Wire shape for a listed tariff. Money stays in integer minor units and is
 * serialized as a decimal string (the billing API convention) so amounts
 * above 2^53 survive JSON exactly; no floating-point conversion ever occurs.
 * Only the permitted listed fields are exposed.
 */
export interface ListedTariffResponse {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly provider: string;
  readonly currency: string;
  readonly ratePerSecondMinor: string;
  readonly customerChargeMinor: string;
  readonly effectiveFrom: Date;
  readonly effectiveUntil: Date | null;
}

function toListedTariffResponse(tariff: ListedTariff): ListedTariffResponse {
  return {
    id: tariff.id,
    name: tariff.name,
    status: tariff.status,
    provider: tariff.provider,
    currency: tariff.currency,
    ratePerSecondMinor: tariff.ratePerSecondMinor.toString(),
    customerChargeMinor: tariff.customerChargeMinor.toString(),
    effectiveFrom: tariff.effectiveFrom,
    effectiveUntil: tariff.effectiveUntil,
  };
}

@Controller()
export class TariffController {
  constructor(
    @Inject(VoiceTariffService) private readonly tariff: VoiceTariffService,
    @Inject(ORGANIZATION_STORE) private readonly organizationStore: OrganizationStore,
    @Inject(AUDIT_STORE) private readonly auditStore: AuditStore,
  ) {}

  /** `GET /admin/organizations/:organizationId/tariffs` */
  @Get('admin/organizations/:organizationId/tariffs')
  @UseGuards(SessionGuard, CsrfGuard)
  async listTariffs(
    @CurrentPrincipal() principal: Principal,
    @Param('organizationId') organizationId: string,
  ): Promise<ListedTariffResponse[]> {
    // Platform billing administrators may read any organization's tariffs
    // without holding a customer-organization membership. Platform authority is
    // checked first and is strictly separated from organization authority.
    if (
      principal.platformRole &&
      canActAsPlatform(principal.platformRole, 'platform:billing:read')
    ) {
      const tariffs = await this.tariff.listTariffs(organizationId);
      return tariffs.map(toListedTariffResponse);
    }

    // Otherwise the caller must be an active member of the organization whose
    // effective permissions (role grants plus any custom delegable grants)
    // include `billing:read`.
    const membership = await this.organizationStore.findMembership(
      organizationId,
      principal.userId,
    );
    if (!membership) {
      await this.recordDenial(principal.userId, organizationId, 'billing:read', 'no_membership');
      throw new ForbiddenException({
        error: {
          code: 'insufficient_permission',
          message: 'This account does not have billing access for this organization.',
        },
      });
    }

    const organization = await this.organizationStore.findOrganizationById(organizationId);
    if (!organization || organization.suspendedAt) {
      await this.recordDenial(
        principal.userId,
        organizationId,
        'billing:read',
        organization ? 'organization_suspended' : 'no_organization',
      );
      throw new ForbiddenException({
        error: {
          code: 'insufficient_permission',
          message: 'This account does not have billing access for this organization.',
        },
      });
    }

    // Custom grants come only from the trusted server-side store. Invalid or
    // unavailable grant data fails closed (403 + denial audit), never open.
    let effective: readonly OrganizationPermission[];
    try {
      const grants = await this.organizationStore.readCustomOrganizationGrants(organizationId);
      effective = effectiveOrganizationPermissions(membership.role, grants);
    } catch {
      await this.recordDenial(principal.userId, organizationId, 'billing:read', 'custom_grants_unavailable');
      throw new ForbiddenException({
        error: {
          code: 'insufficient_permission',
          message: 'This account does not have billing access for this organization.',
        },
      });
    }
    if (!effective.includes('billing:read')) {
      await this.recordDenial(principal.userId, organizationId, 'billing:read', 'insufficient_permission');
      throw new ForbiddenException({
        error: {
          code: 'insufficient_permission',
          message: 'This account does not have billing access for this organization.',
        },
      });
    }

    const tariffs = await this.tariff.listTariffs(organizationId);
    return tariffs.map(toListedTariffResponse);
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

  /** Records a refusal. Never allowed to mask the 403 it accompanies. */
  private async recordDenial(
    userId: string,
    organizationId: string,
    permission: OrganizationPermission,
    reason: string,
  ): Promise<void> {
    assertKnownAuditAction('authorization.denied');
    try {
      await this.auditStore.record({
        organizationId,
        actorUserId: userId,
        action: 'authorization.denied',
        scope: 'ORGANIZATION',
        outcome: 'DENIED',
        metadata: {
          permission,
          reason,
          ...mutationAudit({
            targetType: 'organization',
            targetId: organizationId,
            before: null,
            change: { attemptedPermission: permission },
            after: null,
            reasonCode: reason,
          }),
        },
      });
    } catch {
      // An audit failure must not become a 500 in place of a correct 403.
      process.stderr.write('[authorization] Denial audit unavailable.\n');
    }
  }
}

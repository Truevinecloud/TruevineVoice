/**
 * Admin tariff management API.
 *
 * Two separate authorities reach the same tenant-owned tariffs:
 *
 * 1. **Customer organization routes** (`/admin/organizations/...`) keep the
 *    original contract: membership in the organization, `billing:read` to read
 *    and `billing:update` to write. A platform role never satisfies these
 *    routes.
 * 2. **Platform write routes** (`/platform/billing/organizations/...`) are the
 *    administrative path for mutations. They require
 *    `platform:billing:write` and never require a customer membership. The
 *    organization is still named explicitly in the path and checked to exist;
 *    platform authority is not a licence to omit the target. Reads stay on the
 *    existing route, which already accepts `platform:billing:read`.
 *
 * Both paths call the same domain service, so validation, versioning, overlap
 * checks and audit evidence cannot diverge between them. Platform mutations are
 * audited with `scope = PLATFORM` and the real operator as actor.
 */

import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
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
import { OrganizationGuard, PlatformGuard } from '../auth/organization.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireAcceptedTerms,
  RequireOrganizationPermission,
  RequirePlatformPermission,
} from '../auth/permission.decorators.js';
import type { Principal } from '../auth/principal.js';
import { mutationAudit } from '../auth/sensitive-audit.js';
import { AUDIT_STORE, ORGANIZATION_STORE, type AuditStore, type OrganizationStore } from '../auth/tokens.js';
import {
  VoiceTariffService,
  type CreateTariffInput,
  type ListedTariff,
} from './voice-tariff.service.js';

const Protected = [SessionGuard, OrganizationGuard, CsrfGuard];
const PlatformProtected = [SessionGuard, PlatformGuard, CsrfGuard];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAXIMUM_MINOR = 9_223_372_036_854_775_807n;

function invalid(code: string, message: string): never {
  throw new BadRequestException({ error: { code, message } });
}

function stringField(
  body: Record<string, unknown>,
  field: string,
  label: string,
  maxLength: number,
): string {
  const value = body[field];
  if (typeof value !== 'string') invalid('invalid_tariff', `${label} is required.`);
  const trimmed = value.trim();
  if (!trimmed) invalid('invalid_tariff', `${label} is required.`);
  if (trimmed.length > maxLength) {
    invalid('invalid_tariff', `${label} must be at most ${maxLength} characters.`);
  }
  return trimmed;
}

function minorField(
  body: Record<string, unknown>,
  field: string,
  label: string,
  fallback?: string,
): bigint {
  const raw = body[field];
  if (raw === undefined && fallback !== undefined) return BigInt(fallback);
  if (typeof raw !== 'string' || !/^[0-9]{1,19}$/.test(raw)) {
    invalid('invalid_tariff', `${label} must be a whole number of minor units.`);
  }
  const value = BigInt(raw);
  if (value > MAXIMUM_MINOR) {
    invalid('invalid_tariff', `${label} is above the supported limit.`);
  }
  return value;
}

function dateField(
  body: Record<string, unknown>,
  field: string,
  label: string,
  optional: false,
): Date;
function dateField(
  body: Record<string, unknown>,
  field: string,
  label: string,
  optional: true,
): Date | null;
function dateField(
  body: Record<string, unknown>,
  field: string,
  label: string,
  optional: boolean,
): Date | null {
  const raw = body[field];
  if (optional && (raw === undefined || raw === null || raw === '')) return null;
  if (typeof raw !== 'string' || raw.trim() === '') {
    invalid('invalid_tariff', `${label} is required.`);
  }
  const value = new Date(raw);
  if (Number.isNaN(value.getTime())) {
    invalid('invalid_tariff', `${label} must be a valid date and time.`);
  }
  return value;
}

/** Validates the wire body once for both authorities and every mutation. */
export function parseTariffBody(raw: unknown): CreateTariffInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    invalid('invalid_tariff', 'Tariff details are required.');
  }
  const body = raw as Record<string, unknown>;
  const name = stringField(body, 'name', 'Name', 120);
  const currency = stringField(body, 'currency', 'Currency', 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    invalid('invalid_tariff', 'Currency must be a three-letter code.');
  }
  const ratePerSecondMinor = minorField(body, 'ratePerSecondMinor', 'Rate per second');
  const customerChargeMinor = minorField(
    body,
    'customerChargeMinor',
    'Customer charge',
    '0',
  );
  const effectiveFrom = dateField(body, 'effectiveFrom', 'Effective from', false);
  const effectiveUntil = dateField(body, 'effectiveUntil', 'Effective until', true);
  if (effectiveUntil && effectiveUntil.getTime() <= effectiveFrom.getTime()) {
    invalid('invalid_tariff', 'Effective until must be after effective from.');
  }
  const provider =
    body.provider === undefined || body.provider === null || body.provider === ''
      ? 'generic'
      : stringField(body, 'provider', 'Provider', 32);

  return {
    name,
    currency,
    ratePerSecondMinor,
    customerChargeMinor,
    effectiveFrom,
    effectiveUntil,
    provider,
  };
}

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

export interface PublishedVoicePricingResponse {
  readonly status: 'PUBLISHED' | 'UNAVAILABLE';
  readonly tariff?: {
    readonly id: string;
    readonly name: string;
    readonly currency: string;
    readonly ratePerSecondMinor: string;
    readonly fixedChargeMinor: string;
    readonly estimated60SecondMinor: string;
    readonly effectiveFrom: string;
    readonly effectiveUntil: string | null;
  };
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

function toPublishedVoicePricingResponse(
  tariff: Awaited<ReturnType<VoiceTariffService['findApprovedTariff']>>,
): PublishedVoicePricingResponse {
  if (!tariff) return { status: 'UNAVAILABLE' };

  try {
    const rate = tariff.ratePerSecondMinor;
    const fixed = tariff.customerChargeMinor;
    const estimated60Second = fixed + rate * 60n;
    if (
      rate < 0n ||
      fixed < 0n ||
      estimated60Second < 0n ||
      estimated60Second > MAXIMUM_MINOR ||
      tariff.currency !== 'UGX'
    ) {
      return { status: 'UNAVAILABLE' };
    }
    return {
      status: 'PUBLISHED',
      tariff: {
        id: tariff.id,
        name: tariff.name,
        currency: tariff.currency,
        ratePerSecondMinor: rate.toString(),
        fixedChargeMinor: fixed.toString(),
        estimated60SecondMinor: estimated60Second.toString(),
        effectiveFrom: tariff.effectiveFrom.toISOString(),
        effectiveUntil: tariff.effectiveUntil?.toISOString() ?? null,
      },
    };
  } catch {
    return { status: 'UNAVAILABLE' };
  }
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
    // checked first and is strictly separated from organization authority. The
    // explicit organization target is still resolved, so a guessed id returns
    // 404 and a suspended tenant is refused exactly as it is for writes.
    if (
      principal.platformRole &&
      canActAsPlatform(principal.platformRole, 'platform:billing:read')
    ) {
      await this.requirePlatformOrganization(organizationId);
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
    if (!organization || organization.status !== undefined && organization.status !== 'ACTIVE' || organization.suspendedAt) {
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
      const grants = await this.organizationStore.readCustomOrganizationGrants(
        organizationId,
        principal.userId,
      );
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

  /**
   * `GET /organizations/:organizationId/voice-pricing`
   *
   * Customer-facing pricing discovery returns only the currently effective
   * approved tariff. Drafts, revoked tariffs and future windows are never
   * published through this route.
   */
  @Get('organizations/:organizationId/voice-pricing')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:read')
  async publishedVoicePricing(
    @CurrentOrganization() context: { readonly organizationId: string },
  ): Promise<PublishedVoicePricingResponse> {
    const tariff = await this.tariff.findApprovedTariff(context.organizationId, new Date());
    return toPublishedVoicePricingResponse(tariff);
  }

  /**
   * `POST /platform/billing/organizations/:organizationId/tariffs`
   *
   * Platform Owner path. No customer membership is consulted; the permission,
   * explicit organization path and audit attribution are the authority.
   */
  @Post('platform/billing/organizations/:organizationId/tariffs')
  @UseGuards(...PlatformProtected)
  @RequirePlatformPermission('platform:billing:write')
  async createPlatformTariff(
    @Param('organizationId') organizationId: string,
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
  ): Promise<{ readonly id: string }> {
    await this.requirePlatformOrganization(organizationId);
    return this.tariff.createTariff(
      organizationId,
      principal.userId,
      parseTariffBody(body),
      'PLATFORM',
    );
  }

  /** `PATCH /platform/billing/organizations/:organizationId/tariffs/:tariffId` */
  @Patch('platform/billing/organizations/:organizationId/tariffs/:tariffId')
  @UseGuards(...PlatformProtected)
  @RequirePlatformPermission('platform:billing:write')
  async updatePlatformDraftTariff(
    @Param('organizationId') organizationId: string,
    @Param('tariffId') tariffId: string,
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
  ): Promise<void> {
    await this.requirePlatformOrganization(organizationId);
    requireUuid(tariffId, 'tariff');
    return this.tariff.updateDraftTariff(
      organizationId,
      tariffId,
      principal.userId,
      parseTariffBody(body),
      'PLATFORM',
    );
  }

  /** `PATCH /platform/billing/organizations/:organizationId/tariffs/:tariffId/status` */
  @Patch('platform/billing/organizations/:organizationId/tariffs/:tariffId/status')
  @UseGuards(...PlatformProtected)
  @RequirePlatformPermission('platform:billing:write')
  async updatePlatformTariffStatus(
    @Param('organizationId') organizationId: string,
    @Param('tariffId') tariffId: string,
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
  ): Promise<void> {
    await this.requirePlatformOrganization(organizationId);
    requireUuid(tariffId, 'tariff');
    return this.tariff.updateTariffStatus(
      organizationId,
      tariffId,
      parseStatus(body),
      principal.userId,
      'PLATFORM',
    );
  }

  /** `POST /admin/organizations/:organizationId/tariffs` */
  @Post('admin/organizations/:organizationId/tariffs')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  async createTariff(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: unknown,
  ): Promise<{ readonly id: string }> {
    return this.tariff.createTariff(
      context.organizationId,
      principal.userId,
      parseTariffBody(body),
    );
  }

  /** `PATCH /admin/organizations/:organizationId/tariffs/:tariffId` */
  @Patch('admin/organizations/:organizationId/tariffs/:tariffId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  async updateDraftTariff(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('tariffId') tariffId: string,
    @Body() body: unknown,
  ): Promise<void> {
    requireUuid(tariffId, 'tariff');
    return this.tariff.updateDraftTariff(
      context.organizationId,
      tariffId,
      principal.userId,
      parseTariffBody(body),
    );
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
    @Body() body: unknown,
  ): Promise<void> {
    requireUuid(tariffId, 'tariff');
    return this.tariff.updateTariffStatus(
      context.organizationId,
      tariffId,
      parseStatus(body),
      principal.userId,
    );
  }

  /**
   * Resolves the explicit platform target, or refuses.
   *
   * Platform authority does not make an organization id optional, and a
   * suspended tenant is not silently administered through the platform path.
   */
  private async requirePlatformOrganization(
    organizationId: string,
  ): Promise<{ readonly id: string }> {
    requireUuid(organizationId, 'organization');
    const organization = await this.organizationStore.findOrganizationById(organizationId);
    if (!organization) {
      throw new NotFoundException({
        error: { code: 'organization_not_found', message: 'Organization not found.' },
      });
    }
    if (organization.status !== undefined && organization.status !== 'ACTIVE' || organization.suspendedAt) {
      throw new ForbiddenException({
        error: {
          code: 'organization_suspended',
          message: 'This organization is suspended.',
        },
      });
    }
    return organization;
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

function requireUuid(value: string, label: string): string {
  if (!UUID.test(value)) invalid('invalid_identifier', `Invalid ${label} identifier.`);
  return value;
}

function parseStatus(body: unknown): 'APPROVED' | 'REVOKED' {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    invalid('invalid_tariff_status', 'A tariff status is required.');
  }
  const status = (body as Record<string, unknown>).status;
  if (status !== 'APPROVED' && status !== 'REVOKED') {
    invalid('invalid_tariff_status', 'Status must be APPROVED or REVOKED.');
  }
  return status;
}

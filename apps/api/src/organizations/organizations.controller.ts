/**
 * Organization profile, membership, invitations and ownership.
 *
 * Every route here declares the permission it needs with
 * `@RequireOrganizationPermission`. That declaration is what the guard reads;
 * there is no inline permission check anywhere in this controller, because an
 * inline check is one somebody forgets to update when the route changes.
 *
 * The organization id always comes from the path and is never read from a body
 * or query field. The guard has already proved the caller holds a membership in
 * it before any handler runs.
 */

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireOrganizationPermission,
  RequireAcceptedTerms,
} from '../auth/permission.decorators.js';
import { SessionGuard } from '../auth/session.guard.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import type { Request } from 'express';
import { ipPrefixOf } from '../auth/cookies.js';
import {
  ORGANIZATION_ROLES,
  type OrganizationPermission,
  type OrganizationRole,
} from '@truevine/auth';

import {
  OrganizationsService,
  type InvitationView,
  type MemberView,
  type MembershipSummary,
  type OrganizationSpendingCapView,
  type OrganizationView,
} from './organizations.service.js';

const MAX_SPENDING_CAP_MINOR = 9223372036854775807n;

/**
 * Parses a spending cap supplied as decimal text in integer UGX minor units.
 *
 * Strings avoid JSON number precision loss; floats, signs, decimals and
 * exponents are rejected rather than rounded, because rounding money
 * silently is how a cap of "100.5" becomes an unintended charge authority.
 */
function parseSpendingCapMinor(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new BadRequestException({
      error: {
        code: 'invalid_spending_cap',
        message: 'Spending cap must be a whole UGX minor-unit amount as text.',
      },
    });
  }
  const parsed = BigInt(value);
  if (parsed > MAX_SPENDING_CAP_MINOR) {
    throw new BadRequestException({
      error: {
        code: 'invalid_spending_cap',
        message: 'Spending cap exceeds the supported limit.',
      },
    });
  }
  return parsed;
}

/** Rejects a role value the registry does not define, rather than casting it. */
function parseRole(value: unknown): OrganizationRole {
  if (typeof value !== 'string' || !(ORGANIZATION_ROLES as readonly string[]).includes(value)) {
    throw new Error('A valid organization role is required.');
  }

  return value as OrganizationRole;
}

/**
 * Guards applied to every organization-scoped route.
 *
 * `CsrfGuard` is part of this list, not an afterthought. Without it every
 * mutation below - rename, role change, member removal, invitation, ownership
 * transfer - is forgeable from a same-site context, because the session cookie
 * alone is the credential. `SameSite=Lax` blocks most cross-site POSTs but not
 * all of them, and it is not a control this codebase relies on alone.
 */
const Protected = [SessionGuard, OrganizationGuard, CsrfGuard];

@Controller()
export class OrganizationsController {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  /**
   * `GET /me`
   *
   * No organization guard: the point of this route is to tell the client which
   * organizations the caller may act in, which cannot be answered until that is
   * known. Every organization-scoped route it leads to is guarded in turn.
   */
  @Get('me')
  @UseGuards(SessionGuard)
  async me(@CurrentPrincipal() principal: { userId: string; platformRole: string | null }) {
    const memberships = await this.membershipSummaries(principal.userId);

    return this.organizations.describeCaller(principal.userId, principal.platformRole, memberships);
  }

  /** `GET /organizations/:organizationId` */
  @Get('organizations/:organizationId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('organization:read')
  async getProfile(
    @CurrentOrganization() context: { organizationId: string },
  ): Promise<OrganizationView> {
    return this.organizations.getProfile(context.organizationId);
  }

  /** `PATCH /organizations/:organizationId` */
  @Patch('organizations/:organizationId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('organization:update')
  async updateProfile(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: { readonly name?: unknown; readonly reason?: unknown },
  ): Promise<OrganizationView> {
    return this.organizations.updateProfile(
      context.organizationId,
      principal.userId,
      typeof body.name === 'string' ? body.name : '',
      body.reason,
    );
  }

  /**
   * `PATCH /organizations/:organizationId/spending-cap`
   *
   * A sub-resource of its own, like `members/:userId`, rather than another
   * field on the profile `PATCH`: the profile route requires
   * `organization:update`, but the BILLING role holds `billing:update`
   * without it, and the spending cap is a billing control. Platform-only
   * sessions hold no membership here, so the organization guard denies them
   * regardless of platform role.
   */
  @Patch('organizations/:organizationId/spending-cap')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('billing:update')
  async updateSpendingCap(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: { readonly spendingCapMinor?: unknown; readonly reason?: unknown },
  ): Promise<OrganizationSpendingCapView> {
    return this.organizations.updateSpendingCap(
      context.organizationId,
      principal.userId,
      parseSpendingCapMinor(body.spendingCapMinor),
      body.reason,
    );
  }

  /** `GET /organizations/:organizationId/members` */
  @Get('organizations/:organizationId/members')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('member:read')
  async listMembers(
    @CurrentOrganization() context: { organizationId: string },
  ): Promise<readonly MemberView[]> {
    return this.organizations.listMembers(context.organizationId);
  }

  /**
   * `PATCH /organizations/:organizationId/members/:userId`
   *
   * The target user id comes from the path, and the organization from the same
   * validated path segment. A forged `userId` from another tenant is not a
   * privilege: it is just an id, and the delegation rule applies to it exactly as
   * it would to the caller's own colleague.
   */
  @Patch('organizations/:organizationId/members/:userId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('member:update')
  async changeMemberRole(
    @CurrentOrganization() context: { organizationId: string; role: OrganizationRole },
    @CurrentPrincipal() principal: { userId: string },
    @Param('userId') userId: string,
    @Body() body: { readonly role?: unknown; readonly reason?: unknown },
  ): Promise<{ readonly ok: true }> {
    await this.organizations.changeMemberRole(
      context.organizationId,
      { userId: principal.userId, role: context.role },
      userId,
      parseRole(body.role),
      body.reason,
    );

    return { ok: true };
  }

  /** `DELETE /organizations/:organizationId/members/:userId` */
  @Delete('organizations/:organizationId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('member:remove')
  async removeMember(
    @CurrentOrganization() context: { organizationId: string; role: OrganizationRole },
    @CurrentPrincipal() principal: { userId: string },
    @Param('userId') userId: string,
    @Body() body: { readonly reason?: unknown } = {},
  ): Promise<void> {
    await this.organizations.removeMember(
      context.organizationId,
      { userId: principal.userId, role: context.role },
      userId,
      body.reason,
    );
  }

  /** `GET /organizations/:organizationId/invitations` */
  @Get('organizations/:organizationId/invitations')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('invitation:read')
  async listInvitations(
    @CurrentOrganization() context: { organizationId: string },
  ): Promise<readonly InvitationView[]> {
    return this.organizations.listInvitations(context.organizationId);
  }

  /** `POST /organizations/:organizationId/invitations` */
  @Post('organizations/:organizationId/invitations')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('member:invite')
  async invite(
    @CurrentOrganization() context: { organizationId: string; role: OrganizationRole },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: { readonly email?: unknown; readonly role?: unknown; readonly reason?: unknown },
  ): Promise<InvitationView> {
    return this.organizations.invite(
      context.organizationId,
      { userId: principal.userId, role: context.role },
      typeof body.email === 'string' ? body.email : '',
      parseRole(body.role),
      body.reason,
    );
  }

  /** `DELETE /organizations/:organizationId/invitations/:invitationId` */
  @Delete('organizations/:organizationId/invitations/:invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('invitation:revoke')
  async revokeInvitation(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('invitationId') invitationId: string,
    @Body() body: { readonly reason?: unknown } = {},
  ): Promise<void> {
    await this.organizations.revokeInvitation(
      context.organizationId,
      principal.userId,
      invitationId,
      body.reason,
    );
  }

  /**
   * `POST /invitations/accept`
   *
   * Needs a session but no membership: the caller is by definition not yet a
   * member, which is the only reason this route exists.
   */
  @RequireAcceptedTerms()
  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  // Needs a session but no membership: the caller is by definition not yet a
  // member, which is the only reason this route exists. `CsrfGuard` is still
  // required - a cookie-authenticated mutation needs it wherever it lives.
  @UseGuards(SessionGuard, CsrfGuard)
  async acceptInvitation(
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: { readonly token?: unknown },
  ): Promise<{ readonly organizationId: string }> {
    return this.organizations.acceptInvitation(
      principal.userId,
      typeof body.token === 'string' ? body.token : '',
    );
  }

  /** `POST /invitations/activate`: a valid invite token proves the pending email invitation. */
  @Post('invitations/activate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async activateInvitation(
    @Body() body: { readonly token?: unknown; readonly password?: unknown },
    @Req() request: Request,
  ): Promise<{ readonly organizationId: string }> {
    return this.organizations.activateInvitation(
      typeof body.token === 'string' ? body.token : '',
      typeof body.password === 'string' ? body.password : '',
      ipPrefixOf(request.ip),
    );
  }

  /** `POST /organizations/:organizationId/ownership/transfer` */
  @Post('organizations/:organizationId/ownership/transfer')
  @HttpCode(HttpStatus.OK)
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('ownership:transfer')
  async transferOwnership(
    @CurrentOrganization() context: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Body() body: { readonly newOwnerId?: unknown; readonly reason?: unknown },
  ): Promise<{ readonly ok: true }> {
    await this.organizations.transferOwnership(
      context.organizationId,
      principal.userId,
      typeof body.newOwnerId === 'string' ? body.newOwnerId : '',
      body.reason,
    );

    return { ok: true };
  }

  /**
   * A partial permission snapshot must never be returned: the client would hide
   * controls the server still enforces, or show controls the server denies.
   * Map the infrastructure failure to a safe 503 without echoing its cause.
   */
  private async effectivePermissionsOrUnavailable(
    organizationId: string,
    userId: string,
    role: OrganizationRole,
  ): Promise<readonly OrganizationPermission[]> {
    try {
      return await this.organizations.effectivePermissions(organizationId, userId, role);
    } catch {
      throw new HttpException(
        {
          error: {
            code: 'permissions_unavailable',
            message: 'Effective permissions are temporarily unavailable.',
          },
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  /** Builds the membership list `GET /me` returns, including each role's permissions. */
  private async membershipSummaries(userId: string): Promise<readonly MembershipSummary[]> {
    const memberships = await this.organizations.membershipsFor(userId);

    const summaries = await Promise.all(
      memberships.map(async (membership) => {
        const organizationStatus =
          membership.organization.status ??
          (membership.organization.suspendedAt !== null ? 'SUSPENDED' : 'ACTIVE');
        const unavailable = organizationStatus !== 'ACTIVE';
        const permissions = unavailable
          ? []
          : await this.effectivePermissionsOrUnavailable(
              membership.organization.id,
              userId,
              membership.role as OrganizationRole,
            );
        return {
          organizationId: membership.organization.id,
          organizationSlug: membership.organization.slug,
          organizationName: membership.organization.name,
          organizationStatus,
          // The database enum and the registry role are the same vocabulary; the
          // mapping is explicit so a future divergence fails to compile rather than
          // silently looking `undefined` permissions.
          role: membership.role as OrganizationRole,
          // Sent explicitly so the client's navigation matches what the server will
          // actually permit. The server never trusts these values - they are for
          // presentation only, and every request is re-checked by the guard.
          permissions,
        };
      }),
    );

    return summaries;
  }
}

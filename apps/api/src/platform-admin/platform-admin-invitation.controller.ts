import { Body, Controller, HttpCode, HttpStatus, Inject, Post, UseGuards } from '@nestjs/common';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { CurrentPrincipal } from '../auth/permission.decorators.js';
import type { Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { PlatformAdminService } from './platform-admin.service.js';

/** Public acceptance endpoints are intentionally separate from guarded admin routes. */
@Controller('platform/admin/invitations')
export class PlatformAdminInvitationController {
  constructor(@Inject(PlatformAdminService) private readonly admin: PlatformAdminService) {}

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  accept(@Body() body: Record<string, unknown>) {
    return this.admin.acceptPlatformInvitation(
      typeof body.token === 'string' ? body.token : '',
      typeof body.password === 'string' ? body.password : '',
    );
  }

  @Post('accept-existing')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard, CsrfGuard)
  acceptExisting(@Body() body: Record<string, unknown>, @CurrentPrincipal() principal: Principal) {
    return this.admin.acceptPlatformInvitation(
      typeof body.token === 'string' ? body.token : '',
      '',
      principal.userId,
    );
  }
}

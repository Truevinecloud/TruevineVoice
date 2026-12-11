import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { PlatformGuard } from '../auth/organization.guard.js';
import { CurrentPrincipal, RequirePlatformPermission } from '../auth/permission.decorators.js';
import type { Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { EmailProvidersService } from './email-providers.service.js';

/**
 * Super Admin email-provider configuration.
 *
 * Platform-scoped like payment providers: no organization id anywhere, and
 * `PlatformGuard` refuses a principal without a platform role. Reads require
 * `platform:email:read`; every write requires `platform:email:configure`
 * plus CSRF. The permission registry grants both to PLATFORM_OWNER alone, so
 * customer organizations and other platform roles cannot reach these routes.
 *
 * Static segments (`readiness`, `templates`, `delivery-logs`) are declared
 * before `:id` routes so they can never be captured as an id.
 */
@Controller('platform/email-providers')
export class EmailProvidersController {
  constructor(
    @Inject(EmailProvidersService) private readonly emailProviders: EmailProvidersService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:email:read')
  list(@CurrentPrincipal() principal: Principal) {
    return this.emailProviders.list(principal.userId);
  }

  @Get('readiness')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:email:read')
  readiness(@CurrentPrincipal() principal: Principal) {
    return this.emailProviders.readiness(principal.userId);
  }

  @Get('registration-settings')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:email:read')
  registrationSettings(@CurrentPrincipal() principal: Principal) {
    return this.emailProviders.registrationSettings(principal.userId);
  }

  @Put('registration-settings')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  setRegistrationEnabled(
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.emailProviders.setRegistrationEnabled(principal.userId, body);
  }

  @Get('templates')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:email:read')
  templates(@CurrentPrincipal() principal: Principal) {
    return this.emailProviders.templates(principal.userId);
  }

  @Put('templates/:templateKey/enabled')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  setTemplateEnabled(
    @Param('templateKey') templateKey: string,
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.emailProviders.setTemplateEnabled(principal.userId, templateKey, body);
  }

  @Get('delivery-logs')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:email:read')
  deliveryLogs(
    @CurrentPrincipal() principal: Principal,
    @Query('status') status?: string,
    @Query('workflow') workflow?: string,
    @Query('environment') environment?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('take') take?: string,
  ) {
    return this.emailProviders.deliveryLogs(principal.userId, {
      ...(status !== undefined ? { status } : {}),
      ...(workflow !== undefined ? { workflow } : {}),
      ...(environment !== undefined ? { environment } : {}),
      ...(search !== undefined ? { search } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(take !== undefined ? { take } : {}),
    });
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  create(@Body() body: unknown, @CurrentPrincipal() principal: Principal) {
    return this.emailProviders.create(principal.userId, body);
  }

  @Put(':id')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  update(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.emailProviders.update(principal.userId, id, body);
  }

  @Put(':id/credentials')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  rotateCredentials(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.emailProviders.rotateCredentials(principal.userId, id, body);
  }

  @Put(':id/enabled')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  setEnabled(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.emailProviders.setEnabled(principal.userId, id, body);
  }

  @Put(':id/activation')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  setActive(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.emailProviders.setActive(principal.userId, id, body);
  }

  @Post(':id/test-connection')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  testConnection(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    return this.emailProviders.testConnection(principal.userId, id);
  }

  @Post(':id/test-email')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:email:configure')
  sendTestEmail(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ) {
    return this.emailProviders.sendTestEmail(principal.userId, id, body);
  }

  @Get(':id/history')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:email:read')
  history(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    return this.emailProviders.history(principal.userId, id);
  }
}

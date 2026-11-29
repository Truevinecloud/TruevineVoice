import { Body, Controller, Get, Header, Inject, Module, Param, Put, UseGuards } from '@nestjs/common';
import {
  VOICE_CREDENTIAL_KEY,
  voiceKeyFromEnv,
} from '@truevine/telephony';

import { AuthModule } from '../auth/auth.module.js';
import { CsrfGuard } from '../auth/csrf.guard.js';
import { PlatformGuard } from '../auth/organization.guard.js';
import { CurrentPrincipal, RequirePlatformPermission } from '../auth/permission.decorators.js';
import type { Principal } from '../auth/principal.js';
import { SessionGuard } from '../auth/session.guard.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import {
  environmentOf,
  VOICE_CREDENTIAL_KEY_PREVIOUS,
  VOICE_EMERGENCY_STOP,
  VOICE_FETCH,
  VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
  VoiceProvidersService,
} from './voice-providers.service.js';

/** Gates are opt-in: only the literal string `true` enables them. */
function flagFromEnv(value: string | undefined): boolean {
  return value === 'true';
}

@Controller('platform/voice-providers')
export class VoiceProvidersController {
  constructor(@Inject(VoiceProvidersService) private readonly service: VoiceProvidersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:technical:write')
  list() {
    return this.service.list();
  }

  @Get(':environment/readiness')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:technical:write')
  readiness(@Param('environment') environment: string) {
    return this.service.readiness(environmentOf(environment));
  }

  @Get(':environment/history')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard)
  @RequirePlatformPermission('platform:technical:write')
  history(@Param('environment') environment: string) {
    return this.service.history(environmentOf(environment));
  }

  @Put(':environment')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:technical:write')
  save(@CurrentPrincipal() actor: Principal, @Param('environment') environment: string, @Body() body: unknown) {
    return this.service.save(actor.userId, environmentOf(environment), body);
  }

  @Put(':environment/connection')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:technical:write')
  check(@CurrentPrincipal() actor: Principal, @Param('environment') environment: string) {
    return this.service.testConnection(actor.userId, environmentOf(environment));
  }

  @Put(':environment/activation')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:technical:write')
  activate(@CurrentPrincipal() actor: Principal, @Param('environment') environment: string, @Body() body: unknown) {
    return this.service.activate(actor.userId, environmentOf(environment), body);
  }

  @Put(':environment/rotation')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:technical:write')
  rotate(@CurrentPrincipal() actor: Principal, @Param('environment') environment: string, @Body() body: unknown) {
    return this.service.rotate(actor.userId, environmentOf(environment), body);
  }

  @Put(':environment/reencryption')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionGuard, PlatformGuard, CsrfGuard)
  @RequirePlatformPermission('platform:technical:write')
  reencrypt(@CurrentPrincipal() actor: Principal, @Param('environment') environment: string, @Body() body: unknown) {
    return this.service.reencrypt(actor.userId, environmentOf(environment), body);
  }
}

@Module({
  imports: [AuthModule, InfrastructureModule],
  controllers: [VoiceProvidersController],
  providers: [
    VoiceProvidersService,
    {
      provide: VOICE_CREDENTIAL_KEY,
      useFactory: () => voiceKeyFromEnv(process.env['VOICE_CREDENTIAL_ENCRYPTION_KEY']),
    },
    {
      provide: VOICE_CREDENTIAL_KEY_PREVIOUS,
      useFactory: () => voiceKeyFromEnv(process.env['VOICE_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS']),
    },
    {
      provide: VOICE_PRODUCTION_ACTIVATION_AUTHORIZED,
      useFactory: () => flagFromEnv(process.env['VOICE_PRODUCTION_ACTIVATION_AUTHORIZED']),
    },
    {
      provide: VOICE_EMERGENCY_STOP,
      useFactory: () => flagFromEnv(process.env['VOICE_EMERGENCY_STOP']),
    },
    { provide: VOICE_FETCH, useValue: globalThis.fetch },
  ],
  exports: [VoiceProvidersService],
})
export class VoiceProvidersModule {}

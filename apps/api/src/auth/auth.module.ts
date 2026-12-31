import { correlationIdMiddleware } from '../middleware/correlation-id.middleware.js';
import { AuditContextMiddleware } from './audit-context.js';
import { SECURITY_TRANSACTION } from './security-transaction.js';
/**
 * Authentication and authorization module.
 *
 * Exports the guards and the permission decorators rather than the stores, so
 * other modules depend on the *mechanism* for authorization and never reach into
 * a persistence implementation. AGENTS.md 3 requires cross-module access to go
 * through exported providers.
 *
 * The store implementations are bound here and nowhere else. Swapping Prisma for
 * something else means changing this module's providers and nothing else.
 */

import { MiddlewareConsumer, Module, RequestMethod, type NestModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';

import { AppConfigModule } from '../config/app-config.module.js';
import { EMAIL_DELIVERY_SENDER } from '../email-delivery/tokens.js';
import { EmailDeliveryModule } from '../email-delivery/email-delivery.module.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';

import { AuthController } from './auth.controller.js';
import { AuthExceptionFilter } from './auth-exception.filter.js';
import { AuthService } from './auth.service.js';
import { CsrfGuard } from './csrf.guard.js';
import { CsrfTokenMiddleware } from './csrf-token.middleware.js';
import { OrganizationGuard, PlatformGuard } from './organization.guard.js';
import {
  PrismaAuditStore,
  PrismaSecurityTransaction,
  PrismaAuthStore,
  PrismaOrganizationStore,
  PrismaPlatformRoleStore,
  PrismaProvisioningStore,
} from './prisma-stores.js';
import { RedisRateLimiter } from './rate-limiter.js';
import { SessionGuard } from './session.guard.js';
import {
  AUDIT_STORE,
  AUTH_STORE,
  EMAIL_SENDER,
  ORGANIZATION_STORE,
  PASSWORD_RESET_COOLDOWN_MS,
  PLATFORM_ROLE_STORE,
  PROVISIONING_STORE,
  RATE_LIMITER,
  SIGN_IN_FAILURE_LIMIT,
  SIGN_IN_LOCKOUT_MS,
  TERMS_VERSION,
  WEB_PUBLIC_URL,
  EMAIL_VERIFICATION_TTL_MS,
} from './tokens.js';

/**
 * Security-relevant constants.
 *
 * Declared here rather than in environment variables because none of them is a
 * secret, and a value that silently changed with a deployment would change
 * security behaviour without appearing in a diff. Changing one is a code change.
 */
const DEFAULT_SIGN_IN_FAILURE_LIMIT = 5;
const DEFAULT_SIGN_IN_LOCKOUT_MS = 15 * 60 * 1_000;
const DEFAULT_PASSWORD_RESET_COOLDOWN_MS = 60 * 1_000;
const DEFAULT_EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1_000; // 24 hours

/**
 * The terms version a user must have accepted.
 *
 * Bumping this string is what makes previously-accepted terms insufficient: the
 * acceptance table is keyed by (user, version), so a new version requires a new
 * acceptance rather than inheriting the old one.
 */
const CURRENT_TERMS_VERSION = '2026-10-01';

/**
 * Public base URL of the customer web application.
 *
 * Required, and not defaulted to a plausible-looking value: a password-reset
 * link pointing at the wrong host either 404s for the recipient or, worse, works
 * on a host somebody else controls. Failing the boot is the correct response
 * (AGENTS.md 11).
 */
function webPublicUrl(): string {
  const configured = process.env['WEB_PUBLIC_URL'];

  if (configured === undefined || configured.trim().length === 0) {
    throw new Error(
      'WEB_PUBLIC_URL is not set. Password-reset and invitation links cannot be built without it.',
    );
  }

  return configured;
}

/**
 * The email sender is built by EmailDeliveryModule: it resolves the active
 * database-managed provider when one exists and otherwise falls back to the
 * legacy environment transport, recording every outcome in the delivery
 * logs. `EMAIL_TRANSPORT=http` without its endpoint still throws at first
 * resolution, because a deployment that believes it is sending password
 * resets and is not is worse than one that refuses to start.
 */

@Module({
  // Explicit, even though `InfrastructureModule` is `@Global()`. Relying on a
  // global provider being registered before this module is initialised is an
  // ordering assumption, and it fails in a testing module that overrides the
  // client. Declaring the import states the dependency instead of implying it.
  imports: [AppConfigModule, InfrastructureModule, EmailDeliveryModule],
  controllers: [AuthController],
  providers: [
    { provide: SECURITY_TRANSACTION, useClass: PrismaSecurityTransaction },
    { provide: AUTH_STORE, useClass: PrismaAuthStore },
    { provide: ORGANIZATION_STORE, useClass: PrismaOrganizationStore },
    { provide: PLATFORM_ROLE_STORE, useClass: PrismaPlatformRoleStore },
    { provide: AUDIT_STORE, useClass: PrismaAuditStore },
    { provide: PROVISIONING_STORE, useClass: PrismaProvisioningStore },
    { provide: RATE_LIMITER, useClass: RedisRateLimiter },
    { provide: EMAIL_SENDER, useExisting: EMAIL_DELIVERY_SENDER },
    { provide: WEB_PUBLIC_URL, useFactory: webPublicUrl },
    { provide: SIGN_IN_FAILURE_LIMIT, useValue: DEFAULT_SIGN_IN_FAILURE_LIMIT },
    { provide: SIGN_IN_LOCKOUT_MS, useValue: DEFAULT_SIGN_IN_LOCKOUT_MS },
    { provide: PASSWORD_RESET_COOLDOWN_MS, useValue: DEFAULT_PASSWORD_RESET_COOLDOWN_MS },
    { provide: EMAIL_VERIFICATION_TTL_MS, useValue: DEFAULT_EMAIL_VERIFICATION_TTL_MS },
    { provide: TERMS_VERSION, useValue: CURRENT_TERMS_VERSION },

    AuthService,
    SessionGuard,
    OrganizationGuard,
    PlatformGuard,
    CsrfGuard,
    CsrfTokenMiddleware,
    AuditContextMiddleware,
    // Bound with `APP_FILTER`, not merely listed in `providers`. A `@Catch()`
    // class sitting in the provider array is never applied by Nest: it has to be
    // bound to the filter slot, or the exception reaches the default handler and
    // every `AuthError` returns 500 instead of the 401 or 403 it declared.
    { provide: APP_FILTER, useClass: AuthExceptionFilter },
  ],
  exports: [
    SECURITY_TRANSACTION,
    AuthService,
    SessionGuard,
    OrganizationGuard,
    PlatformGuard,
    CsrfGuard,
    AUTH_STORE,
    ORGANIZATION_STORE,
    PLATFORM_ROLE_STORE,
    AUDIT_STORE,
    PROVISIONING_STORE,
    TERMS_VERSION,
    // Exported because `OrganizationsService` needs them too. A feature module
    // that has to reach into another module's providers is the thing AGENTS.md 3
    // forbids, so these are exported deliberately rather than the service
    // re-declaring its own copies.
    EMAIL_SENDER,
    WEB_PUBLIC_URL,
    EMAIL_VERIFICATION_TTL_MS,
    // Same reasoning as above: `SupportRateLimitGuard` (RBAC-009) reuses the
    // one fixed-window limiter rather than instantiating a second Redis-backed
    // counter with its own configuration.
    RATE_LIMITER,
  ],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(correlationIdMiddleware(), AuditContextMiddleware, CsrfTokenMiddleware)
      .forRoutes({ path: '*path', method: RequestMethod.ALL });
  }
}

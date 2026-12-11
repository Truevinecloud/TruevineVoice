/**
 * Unauthenticated endpoints: sign in, sign out, password reset, terms, registration.
 *
 * These are the only routes that do not require a session. Public registration
 * creates a user with an organization and sends an email verification link.
 * The user must verify their email before they can sign in.
 *
 * Controllers here own HTTP only: routing, status codes, cookies and
 * serialisation. Every decision lives in `AuthService`.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
// From `express`, NOT from `@nestjs/common`: `@nestjs/common` does not export
// these, and importing them from there silently falls back to the global
// `Request`/`Response` that @types/node declares, which have no `.ip` and no
// `.cookie`. The symptom is a wall of "Property 'ip' does not exist" that looks
// like a missing dependency rather than a missing import.
import type { Request, Response } from 'express';

import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { EmailProviderResolverService } from '../email-delivery/email-provider-resolver.service.js';
import { AuthService } from './auth.service.js';
import { CsrfGuard } from './csrf.guard.js';
import {
  CSRF_COOKIE,
  SESSION_COOKIE,
  clearedCookieOptions,
  csrfCookieOptions,
  hashUserAgent,
  ipPrefixOf,
  sessionCookieOptions,
} from './cookies.js';
import { CurrentPrincipal } from './permission.decorators.js';
import type { Principal } from './principal.js';
import { SessionGuard } from './session.guard.js';
import { TERMS_VERSION } from './tokens.js';
import { ORGANIZATION_ROLES, isValidEmail, registrationUnavailable, type OrganizationRole } from '@truevine/auth';

/** Request bodies, validated here so the service can assume well-formed input. */
interface SignInBody {
  readonly email?: unknown;
  readonly password?: unknown;
}

interface PasswordResetBody {
  readonly email?: unknown;
}

interface PasswordResetCompleteBody {
  readonly token?: unknown;
  readonly newPassword?: unknown;
}

interface RegisterBody {
  readonly email?: unknown;
  readonly password?: unknown;
  readonly organizationName?: unknown;
}

/** Runs the same cheap checks the service needs, without leaking which failed. */
function readString(body: { [key: string]: unknown }, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value : '';
}

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(TERMS_VERSION) private readonly termsVersion: string,
    @Inject(APP_CONFIG) private readonly config: ApiConfig,
    // Optional only so hand-constructed unit-test controllers keep compiling:
    // Nest always supplies it (AuthModule imports EmailDeliveryModule), and
    // production therefore always applies the runtime gate. Without it the
    // helper below falls back to the deployment flag alone.
    @Optional() @Inject(EmailProviderResolverService)
    private readonly emailResolver?: EmailProviderResolverService,
  ) {}

  /**
   * Effective public-registration state. Two gates, both must pass:
   * 1. deployment flag `PUBLIC_REGISTRATION_ENABLED` — checked first, and
   *    when off it closes registration regardless of anything else (the
   *    emergency disable an operator controls outside the admin UI);
   * 2. the audited runtime setting managed in Super Admin Settings
   *    (fail-closed when absent or unreadable).
   */
  private async registrationEnabled(): Promise<boolean> {
    if (!this.config.publicRegistrationEnabled) return false;
    if (!this.emailResolver) return true;
    return this.emailResolver.registrationRuntimeEnabled();
  }

  /**
   * `POST /auth/sign-in`
   *
   * On success the session token is set as an HTTP-only cookie and the CSRF token
   * as a readable one. The raw session token is never in the response body: a
   * body is readable by script, and an HTTP-only cookie is not.
   */
  @Post('sign-in')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async signIn(
    @Body() body: SignInBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ readonly ok: true }> {
    const result = await this.authService.signIn(
      readString(body as Record<string, unknown>, 'email'),
      readString(body as Record<string, unknown>, 'password'),
      {
        ipPrefix: ipPrefixOf(request.ip),
        userAgentHash: hashUserAgent(request.headers['user-agent']),
      },
    );

    response.cookie(SESSION_COOKIE, result.sessionToken, sessionCookieOptions(this.config.environment));
    response.cookie(CSRF_COOKIE, result.csrfToken, csrfCookieOptions(this.config.environment));

    return { ok: true };
  }

  /**
   * `POST /auth/sign-out`
   *
   * 204 on success. Requires a session: without one there is nothing to revoke,
   * and answering 204 anyway would let a caller probe which cookies are live by
   * comparing responses.
   */
  @Post('sign-out')
  @HttpCode(HttpStatus.NO_CONTENT)
  // `SessionGuard` is required, not optional. `@CurrentPrincipal` throws without
  // it, and the handler needs `principal.sessionId` to revoke the session - a
  // sign-out that only cleared the cookie would leave a valid token in the
  // database that a stolen copy could still use.
  @UseGuards(SessionGuard, CsrfGuard)
  async signOut(
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.signOut(principal.sessionId, principal.userId);

    // Clear both cookies. A signed-out browser holding a valid-looking session
    // cookie is the state that produces confusing "am I logged in?" behaviour.
    response.clearCookie(SESSION_COOKIE, clearedCookieOptions(sessionCookieOptions(this.config.environment)));
    response.clearCookie(CSRF_COOKIE, clearedCookieOptions(csrfCookieOptions(this.config.environment)));
  }

  /**
   * `POST /auth/password-reset/request`
   *
   * Always 202 with the same body, whether or not the address exists. A 404 here
   * would be an account-existence oracle, and this endpoint is unauthenticated.
   */
  @Post('password-reset/request')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(CsrfGuard)
  async requestPasswordReset(
    @Body() body: PasswordResetBody,
    @Req() request: Request,
  ): Promise<{ readonly accepted: true }> {
    await this.authService.requestPasswordReset(
      readString(body as Record<string, unknown>, 'email'),
      { ipPrefix: ipPrefixOf(request.ip), userAgentHash: null },
    );

    return { accepted: true };
  }

  /** `POST /auth/password-reset/complete` */
  @Post('password-reset/complete')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async completePasswordReset(
    @Body() body: PasswordResetCompleteBody,
    @Res({ passthrough: true }) response: Response,
  ): Promise<{ readonly ok: true }> {
    await this.authService.completePasswordReset(
      readString(body as Record<string, unknown>, 'token'),
      readString(body as Record<string, unknown>, 'newPassword'),
    );

    // Every session was destroyed by the reset, so the browser is signed out and
    // needs a fresh CSRF token for its next mutation.
    response.clearCookie(SESSION_COOKIE, clearedCookieOptions(sessionCookieOptions(this.config.environment)));

    return { ok: true };
  }

  /**
   * `GET /auth/registration-availability`
   *
   * Public, unauthenticated read of the registration gate so the sign-up page
   * can show a registration-unavailable state instead of a form that would be
   * rejected. Exposes only the boolean gate, nothing about any account.
   */
  @Get('registration-availability')
  @HttpCode(HttpStatus.OK)
  async registrationAvailability(): Promise<{ readonly registrationEnabled: boolean }> {
    return { registrationEnabled: await this.registrationEnabled() };
  }

  /**
   * `POST /auth/register`
   *
   * Public registration endpoint (FE-002). Creates a user, an organization with
   * OWNER membership, and sends an email verification link. The user must verify
   * their email before they can sign in.
   *
   * Always returns 201 with a generic message to avoid account enumeration.
   * The response does not reveal whether the email was already registered.
   */
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(CsrfGuard)
  async register(
    @Body() body: RegisterBody,
    @Req() request: Request,
  ): Promise<{ readonly message: string }> {
    if (!(await this.registrationEnabled())) throw registrationUnavailable();
    await this.authService.register(
      readString(body as Record<string, unknown>, 'email'),
      readString(body as Record<string, unknown>, 'password'),
      readString(body as Record<string, unknown>, 'organizationName'),
      { ipPrefix: ipPrefixOf(request.ip), userAgentHash: hashUserAgent(request.headers['user-agent']) },
    );

    return { message: 'If the email is valid, a verification link has been sent. Please check your inbox.' };
  }

  /**
   * `POST /auth/verify-email`
   *
   * Verifies a user's email address using the token from the verification link.
   * This activates the user's account so they can sign in.
   */
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @UseGuards(CsrfGuard)
  async verifyEmail(
    @Body() body: { readonly token?: unknown },
  ): Promise<{ readonly ok: true }> {
    await this.authService.verifyEmail(readString(body as Record<string, unknown>, 'token'));
    return { ok: true };
  }

  /**
   * `POST /auth/resend-verification`
   *
   * Resends the email verification link. Rate limited.
   */
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(CsrfGuard)
  async resendVerification(
    @Body() body: { readonly email?: unknown },
    @Req() request: Request,
  ): Promise<{ readonly accepted: true }> {
    await this.authService.resendEmailVerification(
      readString(body as Record<string, unknown>, 'email'),
      { ipPrefix: ipPrefixOf(request.ip), userAgentHash: null },
    );
    return { accepted: true };
  }

  /**
   * `POST /auth/terms/accept`
   *
   * Requires a session but not membership: terms apply to the person, not to a
   * tenant, and a user with no organization still has to accept them.
   */
  @Post('terms/accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(SessionGuard, CsrfGuard)
  async acceptTerms(
    @CurrentPrincipal() principal: Principal,
    @Req() request: Request,
  ): Promise<void> {
    await this.authService.acceptTerms(principal.userId, this.termsVersion, ipPrefixOf(request.ip));
  }

  /**
   * `GET /auth/terms`
   *
   * Unauthenticated on purpose: the terms must be readable by somebody who has
   * not signed in, which is the point of asking somebody to accept them.
   */
  @Get('terms')
  async currentTerms(): Promise<{ readonly version: string; readonly url: string }> {
    return {
      version: this.termsVersion,
      // No document exists yet. Reporting a version without a URL to read is
      // honest; inventing a link to a page that is not there is not.
      url: '',
    };
  }

  /**
   * `POST /auth/deactivate`
   *
   * Suspends the caller's own account. Reversible, and the response says so
   * rather than leaving the user to guess whether their account survived.
   *
   * Reactivation goes through the password-reset flow, which requires proof of
   * control of the address. There is deliberately no "reactivate me" button.
   */
  @Post('deactivate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(SessionGuard, CsrfGuard)
  async deactivate(
    @CurrentPrincipal() principal: Principal,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.authService.deactivateAccount(principal.userId);

    // The server has already revoked every session; clear the browser's cookies
    // so it is not left holding a credential that no longer works.
    response.clearCookie(SESSION_COOKIE, clearedCookieOptions(sessionCookieOptions(this.config.environment)));
    response.clearCookie(CSRF_COOKIE, clearedCookieOptions(csrfCookieOptions(this.config.environment)));
  }
}

/** Roles the sign-in screen may present. Exposed so the client cannot drift. */
export const ASSIGNABLE_ORGANIZATION_ROLES: readonly OrganizationRole[] = ORGANIZATION_ROLES;

export { isValidEmail };

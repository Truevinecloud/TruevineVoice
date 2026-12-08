import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';

import type { RateLimiter } from './rate-limiter.js';
import { PRINCIPAL, type AuthenticatedRequest } from './principal.js';
import { RATE_LIMITER } from './tokens.js';

/**
 * Requests one operator may make against sensitive platform mutations per
 * window (role grant/revoke, administrator disable/reactivation, organization
 * suspension/reactivation, campaign emergency stop).
 *
 * Deliberately much lower than the read budgets: a human operator performs a
 * handful of these a day, so 30 per minute is generous for legitimate use and
 * finite against scripted probing or a compromised session replaying role
 * changes. The constant lives in code, not the environment, for the same
 * reason the audit limit does: a value that silently changed with a
 * deployment would change security behaviour without appearing in a diff.
 */
export const SENSITIVE_ACTION_RATE_LIMIT = 30;
export const SENSITIVE_ACTION_RATE_WINDOW_MS = 60_000;

/**
 * Rate-limits sensitive platform mutations per authenticated operator.
 *
 * Runs before the platform permission check so that denied probing counts
 * against the budget too, following the audit guard's order. The limiter
 * fails closed by construction (see `RedisRateLimiter`), so an unreachable
 * Redis denies rather than opening an unbounded window.
 */
@Injectable()
export class SensitiveActionRateLimitGuard implements CanActivate {
  constructor(@Inject(RATE_LIMITER) private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const principal = request[PRINCIPAL];

    // No session to attribute attempts to; SessionGuard runs first and refuses
    // the request regardless.
    if (!principal) return true;

    const outcome = await this.limiter.consume(
      `sensitive:${principal.userId}`,
      SENSITIVE_ACTION_RATE_LIMIT,
      SENSITIVE_ACTION_RATE_WINDOW_MS,
    );

    if (!outcome.allowed) {
      throw new HttpException(
        {
          error: {
            code: 'rate_limited',
            message: 'Too many sensitive actions. Try again later.',
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}

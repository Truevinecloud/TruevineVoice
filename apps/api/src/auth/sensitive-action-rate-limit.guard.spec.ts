import { HttpException, HttpStatus, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { RateLimiter, RateLimitOutcome } from './rate-limiter.js';
import { PRINCIPAL, type AuthenticatedRequest, type Principal } from './principal.js';
import {
  SensitiveActionRateLimitGuard,
  SENSITIVE_ACTION_RATE_LIMIT,
  SENSITIVE_ACTION_RATE_WINDOW_MS,
} from './sensitive-action-rate-limit.guard.js';

/**
 * The sensitive-action budget is the only control bounding how fast a stolen
 * operator session can replay role changes or suspensions, so its key and its
 * 429 refusal are asserted directly rather than through the shared
 * always-allow limiter the HTTP suites use.
 */

const PRINCIPAL_VALUE: Principal = {
  userId: 'operator-1',
  email: 'operator@example.com',
  sessionId: 'session-1',
  platformRole: 'PLATFORM_OWNER',
};

function context(request: AuthenticatedRequest, type = 'http'): ExecutionContext {
  return {
    getType: () => type,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function limiterReturning(outcome: RateLimitOutcome): {
  limiter: RateLimiter;
  consume: ReturnType<typeof vi.fn>;
} {
  const consume = vi.fn(async () => outcome);
  return { limiter: { consume }, consume };
}

describe('SensitiveActionRateLimitGuard', () => {
  it('charges the limiter against the operator with the sensitive-action budget', async () => {
    const { limiter, consume } = limiterReturning({ allowed: true, retryAfterMs: 0, remaining: 5 });
    const guard = new SensitiveActionRateLimitGuard(limiter);

    const allowed = await guard.canActivate(context({ [PRINCIPAL]: PRINCIPAL_VALUE }));

    expect(allowed).toBe(true);
    expect(consume).toHaveBeenCalledWith(
      'sensitive:operator-1',
      SENSITIVE_ACTION_RATE_LIMIT,
      SENSITIVE_ACTION_RATE_WINDOW_MS,
    );
  });

  it('refuses an exhausted budget with 429 and a stable error code', async () => {
    const { limiter } = limiterReturning({ allowed: false, retryAfterMs: 1_000, remaining: 0 });
    const guard = new SensitiveActionRateLimitGuard(limiter);

    const attempt = guard.canActivate(context({ [PRINCIPAL]: PRINCIPAL_VALUE }));

    await expect(attempt).rejects.toBeInstanceOf(HttpException);
    await attempt.catch((error: HttpException) => {
      expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(error.getResponse()).toMatchObject({ error: { code: 'rate_limited' } });
    });
  });

  it('does not charge a request with no principal, leaving SessionGuard to refuse it', async () => {
    const { limiter, consume } = limiterReturning({ allowed: true, retryAfterMs: 0, remaining: 1 });
    const guard = new SensitiveActionRateLimitGuard(limiter);

    const allowed = await guard.canActivate(context({}));

    expect(allowed).toBe(true);
    expect(consume).not.toHaveBeenCalled();
  });

  it('ignores non-HTTP contexts', async () => {
    const { limiter, consume } = limiterReturning({ allowed: true, retryAfterMs: 0, remaining: 1 });
    const guard = new SensitiveActionRateLimitGuard(limiter);

    const allowed = await guard.canActivate(context({ [PRINCIPAL]: PRINCIPAL_VALUE }, 'rpc'));

    expect(allowed).toBe(true);
    expect(consume).not.toHaveBeenCalled();
  });
});

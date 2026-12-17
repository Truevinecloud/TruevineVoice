/**
 * Backend-for-frontend proxy allowlist.
 *
 * This module contains the allowlist and test utilities for the API proxy.
 * It is separated from the route handler to satisfy Next.js App Router's
 * strict module export requirements.
 */

/** The API paths this proxy will forward. */
export const ALLOWED_ROUTES: ReadonlyArray<{ readonly method: string; readonly pattern: RegExp }> =
  [
    // Authentication. Mutations are reachable, but the API's CSRF guard applies.
    { method: 'POST', pattern: /^\/auth\/sign-in$/ },
    { method: 'POST', pattern: /^\/auth\/register$/ },
    { method: 'POST', pattern: /^\/auth\/verify-email$/ },
    { method: 'POST', pattern: /^\/auth\/resend-verification$/ },
    { method: 'GET', pattern: /^\/auth\/registration-availability$/ },
    { method: 'POST', pattern: /^\/auth\/sign-out$/ },
    { method: 'POST', pattern: /^\/auth\/terms\/accept$/ },
    { method: 'GET', pattern: /^\/auth\/terms$/ },
    { method: 'POST', pattern: /^\/auth\/password-reset\/request$/ },
    { method: 'POST', pattern: /^\/auth\/password-reset\/complete$/ },

    // The caller.
    { method: 'GET', pattern: /^\/me$/ },

    // Organization resources.
    { method: 'GET', pattern: /^\/organizations\/[^/]+$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/members$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/members\/[^/]+$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/members\/[^/]+$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/invitations$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/invitations$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/invitations\/[^/]+$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/ownership\/transfer$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/wallet$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/wallet\/transactions$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/wallet\/transactions\/[^/]+$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/voice-usage$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/voice-pricing$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/billing$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/billing$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/spending-cap$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/wallet\/top-ups$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/payments\/mtn\/top-up$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/payments\/intents\/[^/]+$/ },
    // MTN's provider callback is public ingress. The API still gates it to the
    // designated sandbox intent and independently verifies status with MTN.
    { method: 'POST', pattern: /^\/payments\/mtn\/callback$/ },
    { method: 'PUT', pattern: /^\/payments\/mtn\/callback$/ },
    // Tenant-scoped custom roles and assignments.
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/roles$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/roles$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+\/(archive|restore)$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+\/duplicate$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+\/assignments$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+\/assignments$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/roles\/[^/]+\/assignments\/[^/]+$/ },

    // Tenant-scoped contacts, groups and resumable CSV imports.
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/contacts$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/contacts\/stats$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/audio-assets$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/audio-assets\/quota$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/audio-assets\/voices$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/audio-assets\/recordings$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/audio-assets\/tts$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/audio-assets\/[^/]+\/playback-link$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/audio-assets\/[^/]+\/content$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/audio-assets\/[^/]+$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/audio-assets\/[^/]+$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/campaigns$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/campaigns$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/campaigns\/[^/]+$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/campaigns\/[^/]+$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/campaigns\/[^/]+$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/campaigns\/[^/]+\/preflight$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/campaigns\/[^/]+\/activate$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/campaigns\/[^/]+\/schedule$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contacts$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/contacts\/[^/]+$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/contacts\/[^/]+$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contacts\/[^/]+\/voice-consent$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contacts\/[^/]+\/suppress$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/contact-groups$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contact-groups$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/contact-groups\/[^/]+$/ },
    { method: 'PATCH', pattern: /^\/organizations\/[^/]+\/contact-groups\/[^/]+$/ },
    { method: 'DELETE', pattern: /^\/organizations\/[^/]+\/contact-groups\/[^/]+$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/contact-groups\/[^/]+\/contacts$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contact-groups\/[^/]+\/contacts\/[^/]+$/ },
    {
      method: 'DELETE',
      pattern: /^\/organizations\/[^/]+\/contact-groups\/[^/]+\/contacts\/[^/]+$/,
    },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contact-imports$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contact-imports\/[^/]+\/batches$/ },
    { method: 'POST', pattern: /^\/organizations\/[^/]+\/contact-imports\/[^/]+\/complete$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/contact-imports\/[^/]+$/ },

    // Tenant-scoped campaign reports.
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/reports\/campaign-status$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/analytics\/summary$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/analytics\/campaigns$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/analytics\/campaigns\/[^/]+$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/analytics\/calls$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/analytics\/calls\.csv$/ },
    { method: 'GET', pattern: /^\/organizations\/[^/]+\/analytics\/campaigns\/[^/]+\/calls$/ },

    // Invitation acceptance.
    { method: 'POST', pattern: /^\/invitations\/accept$/ },
    { method: 'POST', pattern: /^\/invitations\/activate$/ },
    { method: 'POST', pattern: /^\/platform\/admin\/invitations\/accept(-existing)?$/ },
  ];

/** Headers the proxy passes through untouched. */
export const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'x-truevine-csrf',
  'idempotency-key',
  'accept',
  'accept-language',
  'range',
  'if-range',
] as const;

/** Response headers passed back, so the API can set its cookies. */
export const FORWARDED_RESPONSE_HEADERS = ['content-type', 'set-cookie', 'cache-control'] as const;

/** Whether this method and path may be proxied. */
export function isAllowed(method: string, path: string): boolean {
  return ALLOWED_ROUTES.some((route) => route.method === method && route.pattern.test(path));
}

/** The route table, exported so a test can assert the allowlist has not grown. */
export function allowedRoutes(): readonly string[] {
  return ALLOWED_ROUTES.map((route) => `${route.method} ${route.pattern.source}`);
}

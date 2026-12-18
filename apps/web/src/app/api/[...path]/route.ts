/**
 * Backend-for-frontend proxy to the NestJS API.
 *
 * WHY A PROXY AT ALL
 * ------------------
 * The API sets its session cookie as HTTP-only on its own origin. If the browser
 * talked to the API directly, every request would need CORS with credentials and
 * an exact origin, and the deployment topology would have to guarantee the API is
 * browser-reachable. Proxying through the Next origin means the browser only
 * ever speaks to one origin: no CORS, and no assumption about how the API is
 * exposed behind Nginx.
 *
 * WHY IT DOES NOT WEAKEN CSRF
 * ---------------------------
 * The obvious convenience - "read the CSRF cookie here and set the header" -
 * would defeat the double-submit pattern completely, because the proxy runs on
 * the same origin as the attacker-controlled page's target. The cookie would be
 * attached and the header fabricated, and every mutation would be forgeable.
 *
 * So the proxy does exactly three things: forward the cookies, forward whatever
 * headers the client sent, and forward the response. **It never adds a CSRF
 * header.** The browser reads the `tv_csrf` cookie itself - it is deliberately
 * not HTTP-only - and echoes it. That keeps the check genuinely double-submit.
 *
 * The session token never enters JavaScript either: it is set as an HTTP-only
 * cookie by the API and only ever travels as a cookie header.
 */

import * as nextEnv from '@next/env';
import { NextResponse, type NextRequest } from 'next/server';
import { resolve } from 'node:path';

import { apiRequest } from '../../../lib/api-target';
import {
  FORWARDED_REQUEST_HEADERS,
  isAllowed,
} from './allowlist';
import { buildUpstreamResponse } from './proxy-test-utils';

// Next's Turbopack/webpack route workers do not inherit values loaded while
// evaluating next.config.ts. Load the repository environment in this
// server-only proxy so a workspace-local `npm run dev` works from a fresh clone.
nextEnv.loadEnvConfig(resolve(process.cwd(), '../..'));

async function proxy(request: NextRequest): Promise<NextResponse> {
  const path = request.nextUrl.pathname.replace(/^\/api/, '') || '/';

  if (!isAllowed(request.method, path)) {
    // 404 rather than 403: a caller should not be able to probe which API
    // operations exist through this proxy.
    return NextResponse.json(
      { error: { code: 'not_found', message: 'Not found.' } },
      { status: 404 },
    );
  }

  // The query string is part of the request the API must see: list endpoints
  // take their search, filters and cursors from it. Dropping it made every
  // proxied GET behave as if no parameters had been sent at all.
  const target = apiRequest(`${path}${request.nextUrl.search}`);

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }

  // Forward cookies verbatim. The session token stays a cookie and is never
  // exposed to script, here or anywhere else.
  const cookie = request.headers.get('cookie');
  if (cookie !== null) headers.set('cookie', cookie);

  const body =
    request.method === 'GET' || request.method === 'HEAD'
      ? undefined
      : request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data')
        ? await request.arrayBuffer()
        : await request.text();

  let upstream: Response;

  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    // The API being unreachable is not the browser's fault, and leaking the
    // internal URL or the connection error would help somebody map the network.
    return NextResponse.json(
      {
        error: {
          code: 'upstream_unavailable',
          message: 'The service is temporarily unavailable. Please try again.',
        },
      },
      { status: 502 },
    );
  }

  return buildUpstreamResponse(upstream);
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const PUT = proxy;
export const DELETE = proxy;

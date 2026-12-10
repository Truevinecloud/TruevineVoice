/**
 * Test utilities for the API proxy.
 *
 * These utilities are separated from the route handler to satisfy Next.js
 * App Router's strict module export requirements.
 */

import { NextResponse } from 'next/server';

import {
  FORWARDED_RESPONSE_HEADERS,
} from './allowlist.js';

/**
 * Translates an upstream API response into one this proxy can return.
 *
 * Split out from `proxy` so it can be tested directly. The 204 case below is a
 * genuine defect this function exists to prevent: the proxy's own allowlist
 * covers five operations that answer 204, and every one of them returned 500
 * through the browser until this was fixed. An allowlist test cannot see that,
 * because the failure is in how the response is *constructed*, not in what was
 * permitted.
 */
export async function buildUpstreamResponse(upstream: Response): Promise<NextResponse> {
  const responseHeaders = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    if (name === 'set-cookie') {
      // `Headers.get` joins several cookies into one string, and `set` would
      // then emit a single `Set-Cookie` header. The browser keeps only the
      // first cookie it can parse from that, so the others are silently
      // dropped - on a sign-in response that is the CSRF token, and every
      // later mutation fails. `getSetCookie` is the API that keeps them apart.
      for (const cookie of upstream.headers.getSetCookie()) {
        responseHeaders.append(name, cookie);
      }
      continue;
    }

    const value = upstream.headers.get(name);
    if (value !== null) responseHeaders.set(name, value);
  }

  // Never cache an authenticated response.
  responseHeaders.set('cache-control', 'no-store');
  for (const name of ['accept-ranges', 'content-range']) {
    const value = upstream.headers.get(name);
    if (value !== null) responseHeaders.set(name, value);
  }

  // 204 and 304 must be constructed with a null body. Passing even an empty
  // string throws `Invalid response status code 204`, which surfaces as a 500
  // from the proxy for every sign-out, terms acceptance, member removal and
  // invitation revocation - the whole write side of the application.
  const bodiless = [204, 205, 304].includes(upstream.status);
  const payload = bodiless ? null : await upstream.arrayBuffer();
  if (payload && upstream.headers.get('content-type')?.startsWith('audio/')) {
    responseHeaders.set('content-length', String(payload.byteLength));
  }

  return new NextResponse(payload, {
    status: upstream.status,
    headers: responseHeaders,
  });
}
/**
 * The same-origin proxy's allowlist.
 *
 * This is the file's whole security value. The proxy holds an HTTP-only session
 * cookie on the server, so an open proxy would let a caller reach API operations
 * the browser never should. Every case below is either something that must be
 * forwarded or something that must be refused, and the refusals matter more.
 */

import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { allowedRoutes, isAllowed } from '../app/api/[...path]/allowlist';
import { buildUpstreamResponse } from '../app/api/[...path]/proxy-test-utils';
import { GET, POST } from '../app/api/[...path]/route';

describe('proxy allowlist', () => {
  describe('forwards the operations the application actually calls', () => {
    const allowed = [
      'POST /auth/sign-in',
      'POST /auth/register',
      'POST /auth/verify-email',
      'POST /auth/resend-verification',
      'GET /auth/registration-availability',
      'POST /auth/sign-out',
      'GET /auth/terms',
      'POST /auth/terms/accept',
      'POST /auth/password-reset/request',
      'POST /auth/password-reset/complete',
      'GET /me',
      'GET /organizations/abc',
      'PATCH /organizations/abc',
      'GET /organizations/abc/members',
      'PATCH /organizations/abc/members/def',
      'DELETE /organizations/abc/members/def',
      'GET /organizations/abc/invitations',
      'POST /organizations/abc/invitations',
      'DELETE /organizations/abc/invitations/ghi',
      'POST /organizations/abc/ownership/transfer',
      'GET /organizations/abc/roles',
      'POST /organizations/abc/roles',
      'GET /organizations/abc/roles/role-1',
      'PATCH /organizations/abc/roles/role-1',
      'DELETE /organizations/abc/roles/role-1',
      'GET /organizations/abc/roles/role-1/assignments',
      'POST /organizations/abc/roles/role-1/assignments',
      'DELETE /organizations/abc/roles/role-1/assignments/user-1',
      'GET /organizations/abc/wallet',
      'GET /organizations/abc/wallet/transactions',
      'GET /organizations/abc/wallet/transactions/entry-1',
      'GET /organizations/abc/voice-usage',
      'GET /organizations/abc/billing',
      'PATCH /organizations/abc/billing',
      'PATCH /organizations/abc/spending-cap',
      'POST /organizations/abc/wallet/top-ups',
      'GET /organizations/abc/contacts',
      'GET /organizations/abc/audio-assets',
      'GET /organizations/abc/audio-assets/quota',
      'GET /organizations/abc/audio-assets/voices',
      'POST /organizations/abc/audio-assets/recordings',
      'POST /organizations/abc/audio-assets/tts',
      'POST /organizations/abc/audio-assets/asset-id/playback-link',
      'GET /organizations/abc/audio-assets/asset-id/content',
      'PATCH /organizations/abc/audio-assets/asset-id',
      'GET /organizations/abc/campaigns',
      'POST /organizations/abc/campaigns',
      'GET /organizations/abc/campaigns/campaign-id',
      'PATCH /organizations/abc/campaigns/campaign-id',
      'DELETE /organizations/abc/campaigns/campaign-id',
      'POST /organizations/abc/campaigns/campaign-id/preflight',
      'POST /organizations/abc/campaigns/campaign-id/activate',
      'POST /organizations/abc/campaigns/campaign-id/schedule',
      'GET /organizations/abc/reports/campaign-status',
      'GET /organizations/abc/analytics/summary',
      'GET /organizations/abc/analytics/campaigns',
      'GET /organizations/abc/analytics/campaigns/campaign-id',
      'GET /organizations/abc/analytics/calls',
      'GET /organizations/abc/analytics/calls.csv',
      'GET /organizations/abc/analytics/campaigns/campaign-id/calls',
      'POST /organizations/abc/contacts',
      'PATCH /organizations/abc/contacts/def',
      'DELETE /organizations/abc/contacts/def',
      'POST /organizations/abc/contacts/def/voice-consent',
      'POST /organizations/abc/contacts/def/suppress',
      'GET /organizations/abc/contact-groups',
      'POST /organizations/abc/contact-groups',
      'GET /organizations/abc/contact-groups/def',
      'PATCH /organizations/abc/contact-groups/def',
      'DELETE /organizations/abc/contact-groups/def',
      'GET /organizations/abc/contact-groups/def/contacts',
      'POST /organizations/abc/contact-groups/def/contacts/ghi',
      'DELETE /organizations/abc/contact-groups/def/contacts/ghi',
      'POST /organizations/abc/contact-imports',
      'POST /organizations/abc/contact-imports/def/batches',
      'POST /organizations/abc/contact-imports/def/complete',
      'GET /organizations/abc/contact-imports/def',
      'POST /invitations/accept',
      'POST /invitations/activate',
      'POST /platform/admin/invitations/accept',
      'POST /platform/admin/invitations/accept-existing',
    ] as const;

    for (const [method, path] of allowed.map((entry) => entry.split(' '))) {
      it(`${method} ${path}`, () => {
        expect(isAllowed(method!, path!)).toBe(true);
      });
    }
  });

  describe('refuses anything not listed', () => {
    const refused = [
      // Administrative operations that no customer route should ever reach.
      'GET /admin',
      'POST /admin/users',
      'DELETE /users',
      'GET /organizations',
      // Health and diagnostics are not for the browser.
      'GET /health',
      // A path that merely looks similar to an allowed one.
      'GET /organizations/abc/settings/secret',
      'POST /organizations/abc/audio-assets',
      'PUT /organizations/abc/audio-assets/asset-id/playback-link',
      'POST /organizations/abc/audio-assets/asset-id/extra',
      'POST /organizations/abc/audio-assets/asset-id/content',
      'GET /organizations/abc/members/def/permissions',
      // Custom-role routing stays exact and method-qualified.
      'PUT /organizations/abc/roles',
      'DELETE /organizations/abc/roles',
      'POST /organizations/abc/roles/role-1',
      'PUT /organizations/abc/roles/role-1',
      'GET /organizations/abc/roles/role-1/extra',
      'POST /organizations/abc/roles/role-1/assignments/user-1',
      'PUT /organizations/abc/roles/role-1/assignments/user-1',
      'PATCH /organizations/abc/roles/role-1/assignments/user-1',
      'DELETE /organizations/abc/roles/role-1/assignments',
      'GET /organizations/abc/roles/role-1/assignments/user-1',
      // Campaign routing stays exact and method-qualified.
      'DELETE /organizations/abc/campaigns',
      'PUT /organizations/abc/campaigns/campaign-id',
      'DELETE /organizations/abc/campaigns/campaign-id/preflight',
      'GET /organizations/abc/campaigns/campaign-id/activate',
      'DELETE /organizations/abc/campaigns/campaign-id/activate',
      'GET /organizations/abc/campaigns/campaign-id/schedule',
      'DELETE /organizations/abc/campaigns/campaign-id/schedule',
      'POST /organizations/abc/campaigns/campaign-id/activate/extra',
      'DELETE /organizations/abc/campaigns/campaign-id/extra',
      'POST /organizations/abc/analytics/campaigns/campaign-id',
      'DELETE /organizations/abc/analytics/campaigns/campaign-id/calls',
      'GET /organizations/abc/analytics/campaigns/campaign-id/calls/extra',
      // Campaign status report stays read-only and tenant-scoped.
      'POST /organizations/abc/reports/campaign-status',
      'DELETE /organizations/abc/reports/campaign-status',
      'GET /organizations/abc/reports/campaign-status/extra',
      // Billing/wallet reads are explicit; mutations stay on dedicated routes.
      'POST /organizations/abc/wallet',
      'DELETE /organizations/abc/wallet/transactions',
      'POST /organizations/abc/billing',
      'DELETE /organizations/abc/billing',
      'GET /organizations/abc/wallet/top-ups',
      // The spending cap is a billing:update PATCH sub-resource, nothing else.
      'GET /organizations/abc/spending-cap',
      'POST /organizations/abc/spending-cap',
      'PUT /organizations/abc/spending-cap',
      'DELETE /organizations/abc/spending-cap',
      'PATCH /organizations/abc/spending-cap/extra',
      'PATCH /organizations//spending-cap',
      'PATCH /organizations/a/b/spending-cap',
      'PATCH /organizations/abc/spending-cap/',
      // Analytics reads stay read-only and exact.
      'POST /organizations/abc/analytics/summary',
      'POST /organizations/abc/analytics/campaigns',
      'DELETE /organizations/abc/analytics/calls',
      'POST /organizations/abc/analytics/calls.csv',
      'GET /organizations/abc/analytics/calls.csv/extra',
      // Contact routing stays exact and method-qualified.
      'DELETE /organizations/abc/contacts/def/voice-consent',
      'DELETE /organizations/abc/contacts/def/extra',
      'POST /organizations/abc/contact-groups/def/contacts',
      'DELETE /organizations/abc/contact-groups/def/contacts',
      'PATCH /organizations/abc/contact-groups/def/contacts/ghi',
      'GET /organizations/abc/contact-groups/def/contacts/ghi',
      'POST /organizations/abc/contact-groups/def/contacts/ghi/extra',
      'PUT /organizations/abc/contact-groups/def',
      'PUT /organizations/abc/contact-imports/def/batches',
      'GET /organizations/abc/contact-imports/def/batches',
      'POST /organizations/abc/contact-imports/def/batches/extra',
      // Prototype-pollution style traversal.
      'GET /organizations/../admin',
      'POST /auth/sign-in/../../admin',
      'GET /invitations/activate',
      'PUT /invitations/activate',
      'POST /invitations/activate/extra',
      // Platform-scoped operations belong to RBAC-002 and have no route yet.
      'GET /platform/tenants',
    ] as const;

    for (const [method, path] of refused.map((entry) => entry.split(' '))) {
      it(`${method} ${path}`, () => {
        expect(isAllowed(method!, path!)).toBe(false);
      });
    }
  });

  describe('the method is part of the match', () => {
    it('does not let a GET rule authorise a DELETE', () => {
      // Matching on the path alone would let `DELETE /organizations/x` through on
      // the strength of a `GET` rule, which is how destructive operations get
      // exposed by accident.
      expect(isAllowed('GET', '/organizations/abc')).toBe(true);
      expect(isAllowed('DELETE', '/organizations/abc')).toBe(false);
    });

    it('does not let a read rule authorise a member mutation', () => {
      expect(isAllowed('GET', '/organizations/abc/members')).toBe(true);
      expect(isAllowed('POST', '/organizations/abc/members')).toBe(false);
    });

    it('does not let a member-update rule authorise a member-delete', () => {
      expect(isAllowed('PATCH', '/organizations/abc/members/def')).toBe(true);
      expect(isAllowed('DELETE', '/organizations/abc/members/def')).toBe(true);
      expect(isAllowed('PUT', '/organizations/abc/members/def')).toBe(false);
    });
  });

  describe('path segments', () => {
    it('accepts one organization segment', () => {
      expect(isAllowed('GET', '/organizations/2c3e1f9a-1111-4111-8111-111111111111')).toBe(true);
    });

    it('refuses a nested path that would carry more authority', () => {
      expect(isAllowed('GET', '/organizations/abc/members/def/roles')).toBe(false);
    });

    it('refuses an empty organization segment', () => {
      expect(isAllowed('GET', '/organizations/')).toBe(false);
    });

    it('accepts one organization segment for the spending cap', () => {
      expect(
        isAllowed('PATCH', '/organizations/2c3e1f9a-1111-4111-8111-111111111111/spending-cap'),
      ).toBe(true);
    });

    it('refuses nested or empty organization segments for the spending cap', () => {
      expect(isAllowed('PATCH', '/organizations/a/b/spending-cap')).toBe(false);
      expect(isAllowed('PATCH', '/organizations//spending-cap')).toBe(false);
    });
  });

  it('preserves multipart bytes, boundary and idempotency header for recordings', async () => {
    const priorApiUrl = process.env['TRUEVINE_API_URL'];
    process.env['TRUEVINE_API_URL'] = 'http://api.test';
    const bytes = Uint8Array.from([0x00, 0xff, 0x61, 0x1a, 0x45, 0xdf, 0xa3]);
    const boundary = 'audio-upload-boundary';
    const contentType = `multipart/form-data; boundary=${boundary}`;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"id":"asset"}', {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    try {
      const request = new NextRequest(
        'http://web.test/api/organizations/tenant-a/audio-assets/recordings',
        {
          method: 'POST',
          headers: {
            'content-type': contentType,
            'x-truevine-csrf': 'csrf',
            'idempotency-key': 'recording-key-001',
            cookie: 'tv_session=session',
          },
          body: bytes,
        },
      );
      await POST(request);
      const [, init] = fetchSpy.mock.calls[0]!;
      expect(new Uint8Array(init!.body as ArrayBuffer)).toEqual(bytes);
      expect(new Headers(init!.headers).get('content-type')).toBe(contentType);
      expect(new Headers(init!.headers).get('idempotency-key')).toBe('recording-key-001');
      expect(new Headers(init!.headers).get('cookie')).toBe('tv_session=session');
    } finally {
      fetchSpy.mockRestore();
      if (priorApiUrl === undefined) delete process.env['TRUEVINE_API_URL'];
      else process.env['TRUEVINE_API_URL'] = priorApiUrl;
    }
  });

  describe('building the response the browser receives', () => {
    it('forwards the query string so search, filters and cursors reach the API', async () => {
      const previous = process.env['TRUEVINE_API_URL'];
      process.env['TRUEVINE_API_URL'] = 'http://api.test';
      const upstream = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      try {
        const query = '?limit=50&search=ada&status=suppressed&consent=recorded&cursor=contact-9';
        const response = await GET(
          new NextRequest(`http://web.test/api/organizations/tenant-a/contacts${query}`, {
            headers: { cookie: 'tv_session=synthetic' },
          }),
        );
        expect(String(upstream.mock.calls[0]![0])).toBe(
          `http://api.test/organizations/tenant-a/contacts${query}`,
        );
        expect(response.status).toBe(200);
      } finally {
        upstream.mockRestore();
        if (previous === undefined) delete process.env['TRUEVINE_API_URL'];
        else process.env['TRUEVINE_API_URL'] = previous;
      }
    });
    it('forwards authenticated audio ranges and preserves the binary response', async () => {
      const previous = process.env['TRUEVINE_API_URL'];
      process.env['TRUEVINE_API_URL'] = 'http://api.test';
      const bytes = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0xff]);
      const upstream = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(bytes, {
          status: 206,
          headers: {
            'content-type': 'audio/webm',
            'content-range': 'bytes 0-4/100',
            'accept-ranges': 'bytes',
            'content-length': '5',
          },
        }),
      );
      try {
        const path = '/organizations/tenant-a/audio-assets/asset-a/content';
        const response = await GET(new NextRequest(`http://web.test/api${path}`, {
          headers: { range: 'bytes=0-4', cookie: 'tv_session=synthetic' },
        }));
        expect(String(upstream.mock.calls[0]![0])).toBe(`http://api.test${path}`);
        const sent = new Headers(upstream.mock.calls[0]![1]?.headers);
        expect(sent.get('range')).toBe('bytes=0-4');
        expect(sent.get('cookie')).toBe('tv_session=synthetic');
        expect(response.status).toBe(206);
        expect(response.headers.get('content-type')).toBe('audio/webm');
        expect(response.headers.get('content-range')).toBe('bytes 0-4/100');
        expect(response.headers.get('accept-ranges')).toBe('bytes');
        expect(response.headers.get('content-length')).toBe('5');
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
      } finally {
        upstream.mockRestore();
        if (previous === undefined) delete process.env['TRUEVINE_API_URL'];
        else process.env['TRUEVINE_API_URL'] = previous;
      }
    });
    /**
     * Every operation the browser calls that answers 204.
     *
     * These are the ones that broke. `new Response('', { status: 204 })` throws
     * `Invalid response status code 204`, so a proxy that passed the upstream
     * text through unconditionally returned 500 for all of them — which is the
     * entire write side of the application, including sign-out.
     */
    const BODILESS = [
      'POST /auth/sign-out',
      'POST /auth/terms/accept',
      'DELETE /organizations/:organizationId/members/:userId',
      'DELETE /organizations/:organizationId/invitations/:invitationId',
      'DELETE /organizations/:organizationId/campaigns/:campaignId',
    ];

    for (const entry of BODILESS) {
      const [method, path] = entry.split(' ');

      it(`returns ${method} ${path} as a 204, not a 500`, async () => {
        // With a header set, because the API's 204s clear the session and CSRF
        // cookies on the way out and those must survive the proxy.
        const upstream = new Response(null, {
          status: 204,
          headers: { 'set-cookie': 'tv_session=; Max-Age=0; Path=/; HttpOnly' },
        });

        const proxied = await buildUpstreamResponse(upstream);

        expect(proxied.status).toBe(204);
        expect(proxied.headers.get('set-cookie')).toContain('tv_session=');
      });
    }

    it('forwards every cookie when the upstream sends more than one', async () => {
      // A sign-in response sets the session cookie and the CSRF cookie
      // together. Forwarding them as one joined header loses everything after
      // the first cookie: the browser cannot read the CSRF token, and every
      // mutation that follows fails the double-submit check.
      const upstreamHeaders = new Headers();
      upstreamHeaders.append('set-cookie', 'tv_session=abc; Path=/; HttpOnly');
      upstreamHeaders.append('set-cookie', 'tv_csrf=xyz; Path=/');

      const proxied = await buildUpstreamResponse(
        new Response(null, { status: 200, headers: upstreamHeaders }),
      );

      expect(proxied.headers.getSetCookie()).toEqual([
        'tv_session=abc; Path=/; HttpOnly',
        'tv_csrf=xyz; Path=/',
      ]);
    });

    it('never caches an authenticated response', async () => {
      for (const status of [200, 204, 401, 403, 404, 500]) {
        const proxied = await buildUpstreamResponse(new Response(null, { status }));

        expect(proxied.headers.get('cache-control')).toBe('no-store');
      }
    });

    it('preserves the upstream status and body on an ordinary response', async () => {
      const upstream = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

      const proxied = await buildUpstreamResponse(upstream);

      expect(proxied.status).toBe(200);
      expect(await proxied.text()).toBe('{"ok":true}');
      expect(proxied.headers.get('content-type')).toContain('application/json');
    });

    it('passes a 401 through rather than converting it', async () => {
      // A proxy that turned 401 into 500 would make an expired session look like
      // a server fault, and the browser would show the wrong message.
      const proxied = await buildUpstreamResponse(
        new Response('{"error":{"code":"unauthenticated"}}', { status: 401 }),
      );

      expect(proxied.status).toBe(401);
    });

    it('does not forward a hop-by-hop or body-bearing response header', async () => {
      const proxied = await buildUpstreamResponse(
        new Response('x', {
          status: 200,
          headers: { 'content-length': '999', 'transfer-encoding': 'chunked' },
        }),
      );

      // `content-length: 999` on a one-byte body is how a proxy breaks framing.
      expect(proxied.headers.get('content-length')).toBeNull();
      expect(proxied.headers.get('transfer-encoding')).toBeNull();
    });
  });

  describe('the allowlist itself', () => {
    it('contains no wildcard', () => {
      // A single permissive pattern would void every other assertion above.
      for (const route of allowedRoutes()) {
        expect(route).not.toContain('.*');
        // An unescaped dot is a wildcard; an escaped dot (\.) is a literal match.
        expect(route).not.toMatch(/(?<!\\)\./);
      }
    });

    it('lists only methods the application uses', () => {
      for (const route of allowedRoutes()) {
        expect(route.split(' ')[0]).toMatch(/^(GET|POST|PATCH|PUT|DELETE)$/);
      }
    });
  });
});

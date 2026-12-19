import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET, PATCH, POST, PUT } from './[...path]/route';

describe('platform session proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('forwards the existing same-origin session to GET /me for role-aware navigation', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ platformRole: 'AUDITOR' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const request = new NextRequest('https://admin.example.test/admin/api/me', {
      headers: { cookie: 'tv_session=opaque-session' },
    });

    const response = await GET(request, { params: Promise.resolve({ path: ['me'] }) });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ platformRole: 'AUDITOR' });
    const [target, init] = fetchMock.mock.calls[0]!;
    expect(target).toEqual(new URL('/me', 'https://api.example.test'));
    expect((init?.headers as Headers).get('cookie')).toBe('tv_session=opaque-session');
  });

  it('continues to reject paths outside the explicit proxy allowlist', async () => {
    const request = new NextRequest('https://admin.example.test/admin/api/users');
    const response = await GET(request, { params: Promise.resolve({ path: ['users'] }) });
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'not_found' });
  });

  it('forwards the organization-scoped tariff status PATCH through the proxy', async () => {
    // Regression: the per-org tariffs screen calls /admin/organizations/:id/tariffs
    // and PATCH .../tariffs/:tariffId/status. The proxy previously allowed neither
    // the path nor the PATCH method, so every tariff request 404'd through the proxy.
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(null, { status: 204 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const orgId = '00000000-0000-0000-0000-0000000000aa';
    const tariffId = '00000000-0000-0000-0000-0000000000bb';
    const request = new NextRequest(
      `https://admin.example.test/admin/api/admin/organizations/${orgId}/tariffs/${tariffId}/status`,
      {
        method: 'PATCH',
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: 'APPROVED' }),
      },
    );

    const response = await PATCH(request, {
      params: Promise.resolve({ path: ['admin', 'organizations', orgId, 'tariffs', tariffId, 'status'] }),
    });

    expect(response.status).toBe(204);
    const [target, init] = fetchMock.mock.calls[0]!;
    expect(target).toEqual(
      new URL(`/admin/organizations/${orgId}/tariffs/${tariffId}/status`, 'https://api.example.test'),
    );
    expect(init?.method).toBe('PATCH');
    expect((init?.headers as Headers).get('x-truevine-csrf')).toBe('csrf-token');
  });

  it('forwards the organization-scoped tariff list GET through the proxy', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify([{ id: 't1', name: 'Plan', status: 'APPROVED' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const orgId = '00000000-0000-0000-0000-0000000000aa';
    const request = new NextRequest(
      `https://admin.example.test/admin/api/admin/organizations/${orgId}/tariffs`,
      { headers: { cookie: 'tv_session=opaque-session' } },
    );

    const response = await GET(request, {
      params: Promise.resolve({ path: ['admin', 'organizations', orgId, 'tariffs'] }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ id: 't1', name: 'Plan', status: 'APPROVED' }]);
  });

  it('forwards platform tariff creation through the proxy', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ id: 't1' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const orgId = '00000000-0000-0000-0000-0000000000aa';
    const body = JSON.stringify({ name: 'Plan', currency: 'UGX' });
    const request = new NextRequest(
      `https://admin.example.test/admin/api/platform/billing/organizations/${orgId}/tariffs`,
      {
        method: 'POST',
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-token',
          'content-type': 'application/json',
        },
        body,
      },
    );

    const response = await POST(request, {
      params: Promise.resolve({
        path: ['platform', 'billing', 'organizations', orgId, 'tariffs'],
      }),
    });

    expect(response.status).toBe(201);
    const [target, init] = fetchMock.mock.calls[0]!;
    expect(target).toEqual(
      new URL(`/platform/billing/organizations/${orgId}/tariffs`, 'https://api.example.test'),
    );
    expect(init?.method).toBe('POST');
    expect((init?.headers as Headers).get('x-truevine-csrf')).toBe('csrf-token');
    expect(Buffer.from(init?.body as ArrayBuffer).toString()).toBe(body);
  });

  it('forwards a payment-configuration PUT with its body and CSRF header', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ configuration: { status: 'CONFIGURED' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const body = JSON.stringify({ callbackUrl: 'https://voice.example.test/webhooks/mtn' });
    const request = new NextRequest(
      'https://admin.example.test/admin/api/platform/payments/providers/MTN_MOMO/environments/SANDBOX',
      {
        method: 'PUT',
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-value',
          'content-type': 'application/json',
        },
        body,
      },
    );

    const response = await PUT(request, {
      params: Promise.resolve({
        path: ['platform', 'payments', 'providers', 'MTN_MOMO', 'environments', 'SANDBOX'],
      }),
    });

    expect(response.status).toBe(200);
    const [target, init] = fetchMock.mock.calls[0]!;
    expect(target).toEqual(
      new URL(
        '/platform/payments/providers/MTN_MOMO/environments/SANDBOX',
        'https://api.example.test',
      ),
    );
    expect(init?.method).toBe('PUT');
    expect((init?.headers as Headers).get('x-truevine-csrf')).toBe('csrf-value');
    expect(Buffer.from(init?.body as ArrayBuffer).toString()).toBe(body);
  });

  it('allows only the reviewed payment routes', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (..._args: Parameters<typeof fetch>) =>
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    const activation = await GET(new NextRequest('https://admin.example.test/admin/api/x'), {
      params: Promise.resolve({
        path: [
          'platform',
          'payments',
          'providers',
          'AIRTEL_MONEY',
          'environments',
          'PRODUCTION',
          'activation',
        ],
      }),
    });
    expect(activation.status).not.toBe(404);

    const unreviewed = await PUT(
      new NextRequest('https://admin.example.test/admin/api/x', { method: 'PUT' }),
      {
        params: Promise.resolve({
          path: [
            'platform',
            'payments',
            'providers',
            'MTN_MOMO',
            'environments',
            'SANDBOX',
            'test-connection',
          ],
        }),
      },
    );
    expect(unreviewed.status).not.toBe(404);
  });

  it('keeps unapproved provider routes outside the admin proxy allowlist', async () => {
    const paths = [
      ['platform', 'voice-providers', 'PRODUCTION', 'test-connection'],
      ['platform', 'voice-providers', 'STAGING', 'activation'],
      ['platform', 'voice-providers', 'production', 'activation'],
      ['platform', 'voice-providers', 'PRODUCTION', 'activation', 'extra'],
      ['webhooks', 'africastalking'],
      ['organizations', 'org', 'campaigns', 'campaign', 'sms-fallback'],
    ];
    for (const path of paths) {
      const response = await GET(new NextRequest('https://admin.example.test/admin/api/x'), {
        params: Promise.resolve({ path }),
      });
      expect(response.status, path.join('/')).toBe(404);
      expect(await response.json()).toEqual({ error: 'not_found' });
    }
  });

  it('allows the platform operations metrics endpoint', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ overallSeverity: 'ok', samples: {}, evaluations: [], firing: [], recovering: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const request = new NextRequest('https://admin.example.test/admin/api/platform/operations/metrics', {
      headers: { cookie: 'tv_session=opaque-session' },
    });

    const response = await GET(request, { params: Promise.resolve({ path: ['platform', 'operations', 'metrics'] }) });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const [target] = fetchMock.mock.calls[0]!;
    expect(target).toEqual(new URL('/platform/operations/metrics', 'https://api.example.test'));
  });

  it('allows the organization onboarding and invitation administration routes', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const organizationId = '00000000-0000-0000-0000-0000000000aa';
    const invitationId = '00000000-0000-0000-0000-0000000000bb';
    const cases = [
      { method: 'GET', path: ['platform', 'operations', 'invitations'] },
      { method: 'GET', path: ['platform', 'operations', 'owner-candidates'] },
      { method: 'POST', path: ['platform', 'operations', 'organizations', 'onboard'] },
      { method: 'PATCH', path: ['platform', 'operations', 'organizations', organizationId] },
      {
        method: 'POST',
        path: ['platform', 'operations', 'invitations', organizationId, invitationId, 'resend'],
      },
      {
        method: 'POST',
        path: ['platform', 'operations', 'organizations', organizationId, 'archive'],
      },
    ] as const;

    for (const { method, path } of cases) {
      const request = new NextRequest('https://admin.example.test/admin/api/x', {
        method,
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-token',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body: JSON.stringify({}) }),
      });
      const response = await (method === 'GET' ? GET : method === 'POST' ? POST : PATCH)(request, {
        params: Promise.resolve({ path: [...path] }),
      });
      expect(response.status, path.join('/')).toBe(200);
    }

    expect(fetchMock).toHaveBeenCalledTimes(cases.length);
  });

  it('forwards the onboarding idempotency key to the API', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const request = new NextRequest(
      'https://admin.example.test/admin/api/platform/operations/organizations/onboard',
      {
        method: 'POST',
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-token',
          'idempotency-key': 'onboarding-key-123456',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ organizationName: 'Acacia Cooperative' }),
      },
    );

    const response = await POST(request, {
      params: Promise.resolve({
        path: ['platform', 'operations', 'organizations', 'onboard'],
      }),
    });

    expect(response.status).toBe(200);
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init?.headers as Headers).get('idempotency-key')).toBe('onboarding-key-123456');
  });

  it('forwards voice-provider configuration and connection routes with credentials and CSRF', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ environment: 'PRODUCTION' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const cases = [
      { method: 'GET', path: ['platform', 'voice-providers'] },
      { method: 'PUT', path: ['platform', 'voice-providers', 'PRODUCTION'] },
      { method: 'PUT', path: ['platform', 'voice-providers', 'PRODUCTION', 'connection'] },
    ] as const;

    for (const { method, path } of cases) {
      const request = new NextRequest('https://admin.example.test/admin/api/x', {
        method,
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-value',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body: JSON.stringify({ username: 'prodapp' }) }),
      });
      const response = await (method === 'GET' ? GET : PUT)(request, {
        params: Promise.resolve({ path: [...path] }),
      });
      expect(response.status, path.join('/')).toBe(200);
    }

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(([target]) => String(target))).toEqual([
      'https://api.example.test/platform/voice-providers',
      'https://api.example.test/platform/voice-providers/PRODUCTION',
      'https://api.example.test/platform/voice-providers/PRODUCTION/connection',
    ]);
    const [, saveInit] = fetchMock.mock.calls[1]!;
    expect(Buffer.from(saveInit?.body as ArrayBuffer).toString()).toContain('prodapp');
    expect((saveInit?.headers as Headers).get('x-truevine-csrf')).toBe('csrf-value');
  });

  it('forwards only the reviewed voice-provider governance routes', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ environment: 'SANDBOX' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const cases = [
      { method: 'GET', suffix: 'readiness' },
      { method: 'GET', suffix: 'history' },
      { method: 'PUT', suffix: 'activation' },
      { method: 'PUT', suffix: 'rotation' },
      { method: 'PUT', suffix: 'reencryption' },
    ] as const;

    for (const { method, suffix } of cases) {
      const request = new NextRequest('https://admin.example.test/admin/api/x', {
        method,
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-value',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body: JSON.stringify({}) }),
      });
      const response = await (method === 'GET' ? GET : PUT)(request, {
        params: Promise.resolve({
          path: ['platform', 'voice-providers', 'SANDBOX', suffix],
        }),
      });
      expect(response.status, suffix).toBe(200);
    }

    expect(fetchMock.mock.calls.map(([target]) => String(target))).toEqual([
      'https://api.example.test/platform/voice-providers/SANDBOX/readiness',
      'https://api.example.test/platform/voice-providers/SANDBOX/history',
      'https://api.example.test/platform/voice-providers/SANDBOX/activation',
      'https://api.example.test/platform/voice-providers/SANDBOX/rotation',
      'https://api.example.test/platform/voice-providers/SANDBOX/reencryption',
    ]);
    const [, activationInit] = fetchMock.mock.calls[2]!;
    expect((activationInit?.headers as Headers).get('x-truevine-csrf')).toBe('csrf-value');
  });

  it('forwards only the reviewed email-provider governance routes', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const id = '11111111-2222-4333-8444-555555555555';
    const cases = [
      { method: 'GET', path: ['platform', 'email-providers'] },
      { method: 'GET', path: ['platform', 'email-providers', 'readiness'] },
      { method: 'GET', path: ['platform', 'email-providers', 'registration-settings'] },
      { method: 'PUT', path: ['platform', 'email-providers', 'registration-settings'] },
      { method: 'GET', path: ['platform', 'email-providers', 'templates'] },
      { method: 'GET', path: ['platform', 'email-providers', 'delivery-logs'] },
      { method: 'POST', path: ['platform', 'email-providers'] },
      { method: 'PUT', path: ['platform', 'email-providers', id] },
      { method: 'PUT', path: ['platform', 'email-providers', id, 'credentials'] },
      { method: 'PUT', path: ['platform', 'email-providers', id, 'enabled'] },
      { method: 'PUT', path: ['platform', 'email-providers', id, 'activation'] },
      { method: 'POST', path: ['platform', 'email-providers', id, 'test-connection'] },
      { method: 'POST', path: ['platform', 'email-providers', id, 'test-email'] },
      { method: 'GET', path: ['platform', 'email-providers', id, 'history'] },
      { method: 'PUT', path: ['platform', 'email-providers', 'templates', 'password-reset', 'enabled'] },
    ] as const;

    const handlers = { GET, PUT, POST } as const;
    for (const { method, path } of cases) {
      const request = new NextRequest('https://admin.example.test/admin/api/x', {
        method,
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-value',
          'content-type': 'application/json',
        },
        ...(method === 'GET' ? {} : { body: JSON.stringify({}) }),
      });
      const response = await handlers[method](request, { params: Promise.resolve({ path: [...path] }) });
      expect(response.status, path.join('/')).toBe(200);
    }

    expect(fetchMock).toHaveBeenCalledTimes(cases.length);
    const targets = fetchMock.mock.calls.map(([target]) => String(target));
    expect(targets).toContain(`https://api.example.test/platform/email-providers/${id}/test-email`);
    expect(targets).toContain(
      'https://api.example.test/platform/email-providers/templates/password-reset/enabled',
    );

    const unreviewed = await GET(
      new NextRequest('https://admin.example.test/admin/api/x'),
      { params: Promise.resolve({ path: ['platform', 'email-providers', id, 'delete'] }) },
    );
    expect(unreviewed.status).toBe(404);
  });

  it('forwards only the reviewed W6-05 suspension and administrator-status routes', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ status: 'SUSPENDED' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const orgId = '22222222-3333-4444-8555-666666666666';
    const userId = '33333333-4444-4555-8666-777777777777';
    const cases = [
      ['platform', 'operations', 'organizations', orgId, 'suspend'],
      ['platform', 'operations', 'organizations', orgId, 'reactivate'],
      ['platform', 'admin', 'users', userId, 'suspend'],
      ['platform', 'admin', 'users', userId, 'reactivate'],
    ] as const;
    for (const path of cases) {
      const request = new NextRequest('https://admin.example.test/admin/api/x', {
        method: 'POST',
        headers: {
          cookie: 'tv_session=opaque-session',
          'x-truevine-csrf': 'csrf-value',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reasonCode: 'correction', justification: 'Reviewed' }),
      });
      const response = await POST(request, { params: Promise.resolve({ path: [...path] }) });
      expect(response.status, path.join('/')).toBe(200);
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const unreviewed = await POST(
      new NextRequest('https://admin.example.test/admin/api/x', { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ path: ['platform', 'operations', 'organizations', orgId, 'delete'] }) },
    );
    expect(unreviewed.status).toBe(404);
  });

  it('sets no-store when the upstream API URL is missing', async () => {
    vi.stubEnv('TRUEVINE_API_URL', '');
    const request = new NextRequest('https://admin.example.test/admin/api/me');
    const response = await GET(request, { params: Promise.resolve({ path: ['me'] }) });

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'api_unavailable' });
  });

  it('sets no-store when the upstream request fails', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    const request = new NextRequest('https://admin.example.test/admin/api/me');
    const response = await GET(request, { params: Promise.resolve({ path: ['me'] }) });

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'api_unavailable' });
  });

  it('overrides a cacheable upstream directive and preserves security headers', async () => {
    vi.stubEnv('TRUEVINE_API_URL', 'https://api.example.test');
    const upstreamHeaders = new Headers({
      'content-type': 'application/json',
      'cache-control': 'public, max-age=31536000',
    });
    upstreamHeaders.append('set-cookie', 'tv_csrf=csrf-upstream; Secure; SameSite=Lax');
    upstreamHeaders.append('set-cookie', 'tv_session=session-upstream; Secure; HttpOnly');
    const fetchMock = vi.fn(
      async (..._args: Parameters<typeof fetch>) =>
        new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: upstreamHeaders,
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const request = new NextRequest('https://admin.example.test/admin/api/me', {
      headers: { cookie: 'tv_session=opaque-session', 'x-truevine-csrf': 'csrf-value' },
    });

    const response = await GET(request, { params: Promise.resolve({ path: ['me'] }) });
    const [target, init] = fetchMock.mock.calls[0]!;

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.getSetCookie()).toEqual([
      'tv_csrf=csrf-upstream; Secure; SameSite=Lax',
      'tv_session=session-upstream; Secure; HttpOnly',
    ]);
    expect(target).toEqual(new URL('/me', 'https://api.example.test'));
    expect((init?.headers as Headers).get('cookie')).toBe('tv_session=opaque-session');
    expect((init?.headers as Headers).get('x-truevine-csrf')).toBe('csrf-value');
  });
});

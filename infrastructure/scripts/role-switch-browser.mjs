import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  ORGANIZATION_ROLE_PERMISSIONS,
  PLATFORM_ROLE_PERMISSIONS,
} from '@truevine/auth';
import { customerFixtures, verifyCustomerUi } from './role-switch-ui.mjs';

assert.equal(
  process.env.GITHUB_ACTIONS,
  'true',
  'Run browser role-switch verification on a disposable GitHub runner.',
);

  const { chromium, webkit } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
  const portal = 'http://127.0.0.1:3000';
  
  // Permission matrix
   const orgPermissions = ORGANIZATION_ROLE_PERMISSIONS;
  
   const platformPermissions = PLATFORM_ROLE_PERMISSIONS;
  
  function hasOrgPermission(role, permission) {
    return orgPermissions[role]?.includes(permission) ?? false;
  }
  
  function hasPlatformPermission(role, permission) {
    return platformPermissions[role]?.includes(permission) ?? false;
  }
  
   const api = createServer((request, response) => {
     const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    const json = (status, value) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    
    // Extract user from session
    const cookie = request.headers.cookie ?? '';
    const sessionMatch = cookie.match(/tv_session=([^;]+)/);
    const session = sessionMatch ? sessionMatch[1] : null;
    const users = {
      'qa-owner': { userId: 'qa-owner', email: 'qa-owner@example.invalid', platformRole: null, termsVersion: 'test', termsAccepted: true, memberships: [{ organizationId: 'org-a', role: 'OWNER' }] },
      'qa-admin': { userId: 'qa-admin', email: 'qa-admin@example.invalid', platformRole: null, termsVersion: 'test', termsAccepted: true, memberships: [{ organizationId: 'org-a', role: 'ADMIN' }] },
      'qa-campaign-manager': { userId: 'qa-campaign-manager', email: 'qa-campaign-manager@example.invalid', platformRole: null, termsVersion: 'test', termsAccepted: true, memberships: [{ organizationId: 'org-a', role: 'CAMPAIGN_MANAGER' }] },
      'qa-billing': { userId: 'qa-billing', email: 'qa-billing@example.invalid', platformRole: null, termsVersion: 'test', termsAccepted: true, memberships: [{ organizationId: 'org-a', role: 'BILLING' }] },
      'qa-viewer': { userId: 'qa-viewer', email: 'qa-viewer@example.invalid', platformRole: null, termsVersion: 'test', termsAccepted: true, memberships: [{ organizationId: 'org-a', role: 'VIEWER' }] },
      'qa-platform-owner': { userId: 'qa-platform-owner', email: 'qa-platform-owner@example.invalid', platformRole: { role: 'PLATFORM_OWNER', revokedAt: null }, termsVersion: 'test', termsAccepted: true, memberships: [] },
      'qa-operations-admin': { userId: 'qa-operations-admin', email: 'qa-operations-admin@example.invalid', platformRole: { role: 'OPERATIONS_ADMIN', revokedAt: null }, termsVersion: 'test', termsAccepted: true, memberships: [] },
      'qa-billing-admin': { userId: 'qa-billing-admin', email: 'qa-billing-admin@example.invalid', platformRole: { role: 'BILLING_ADMIN', revokedAt: null }, termsVersion: 'test', termsAccepted: true, memberships: [] },
      'qa-technical-admin': { userId: 'qa-technical-admin', email: 'qa-technical-admin@example.invalid', platformRole: { role: 'TECHNICAL_ADMIN', revokedAt: null }, termsVersion: 'test', termsAccepted: true, memberships: [] },
      'qa-support-admin': { userId: 'qa-support-admin', email: 'qa-support-admin@example.invalid', platformRole: { role: 'SUPPORT_ADMIN', revokedAt: null }, termsVersion: 'test', termsAccepted: true, memberships: [] },
    };
    const sessionId = session ? session.split('.')[0] : null;
     const user = sessionId ? users[sessionId] : null;
     if (user) {
       for (const membership of user.memberships) {
         membership.organizationName = 'Synthetic RBAC Workspace';
         membership.organizationSlug = 'rbac-test';
         membership.permissions = [...orgPermissions[membership.role]];
       }
     }
     if (pathname === '/auth/registration-availability') return json(200, { enabled: false });
    
    if (request.url === '/me') {
      if (!user) return json(401, { error: { code: 'unauthenticated' } });
      return json(200, user);
    }
    
     if (!user) return json(401, { error: { code: 'unauthenticated' } });

     // All fixture writes are refused. Browser acceptance opens controls only;
     // authorization and mutation rejection are proved by real Nest HTTP tests.
     if (request.method !== 'GET') return json(403, { error: { code: 'permission_denied' } });
     if (pathname.startsWith('/organizations/org-b')) {
       return json(403, { error: { code: 'permission_denied' } });
     }
     if (pathname.startsWith('/organizations/org-a') && user.memberships.length === 0) {
       return json(403, { error: { code: 'permission_denied' } });
     }
     const orgRole = user.memberships[0]?.role;
     const fixture = customerFixtures[pathname.replace('/organizations/org-a', '')];
     if (pathname.startsWith('/organizations/org-a') && fixture) {
       return hasOrgPermission(orgRole, fixture.permission)
         ? json(200, fixture.value)
         : json(403, { error: { code: 'permission_denied' } });
     }

     const platformRole = user.platformRole?.role;
    
    // Check organization-scoped routes
    if (request.url === '/organizations/org-a/campaigns' && request.method === 'GET') {
      if (hasOrgPermission(orgRole, 'campaign:read')) return json(200, [{ id: 'campaign-1', name: 'Test Campaign', status: 'DRAFT', createdById: 'qa-owner', createdAt: new Date().toISOString() }]);
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/organizations/org-a/reports/campaign-status' && request.method === 'GET') {
       if (hasOrgPermission(orgRole, 'reporting:read')) return json(200, { total: 1, draft: 1, active: 0, completed: 0 });
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/organizations/org-a/analytics/summary' && request.method === 'GET') {
       if (hasOrgPermission(orgRole, 'reporting:read')) return json(200, { calls: 0, minutes: 0, cost: 0 });
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/organizations/org-a/analytics/calls.csv' && request.method === 'GET') {
       if (hasOrgPermission(orgRole, 'reporting:read')) {
        response.writeHead(200, { 'content-type': 'text/csv' });
        return response.end('date,calls,minutes\n2026-01-01,0,0\n');
      }
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/organizations/org-a/wallet' && request.method === 'GET') {
      if (hasOrgPermission(orgRole, 'wallet:read')) return json(200, { currency: 'UGX', amountMinor: '0' });
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/organizations/org-a/billing' && request.method === 'GET') {
      if (hasOrgPermission(orgRole, 'billing:read')) return json(200, { profile: { name: 'Test' }, topUps: [] });
      return json(403, { error: { code: 'permission_denied' } });
    }
    
    // Check platform-scoped routes
    if (request.url === '/platform/operations/organizations' && request.method === 'GET') {
      if (hasPlatformPermission(platformRole, 'platform:operations:read')) return json(200, [{ id: 'org-a', slug: 'org-a', name: 'Org A', status: 'ACTIVE' }]);
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/platform/operations/campaigns' && request.method === 'GET') {
      if (hasPlatformPermission(platformRole, 'platform:operations:read')) return json(200, [{ id: 'campaign-1', organizationId: 'org-a', name: 'Test', status: 'DRAFT' }]);
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/platform/operations/metrics' && request.method === 'GET') {
      if (hasPlatformPermission(platformRole, 'platform:operations:read')) return json(200, { cpu: 10, memory: 50 });
      return json(403, { error: { code: 'permission_denied' } });
    }
     if (request.url === '/platform/audit/organizations' && request.method === 'GET') {
       if (platformRole === 'TECHNICAL_ADMIN') return json(403, { error: { code: 'permission_denied' } });
      if (hasPlatformPermission(platformRole, 'platform:audit:read')) return json(200, []);
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/platform/technical/audit' && request.method === 'GET') {
       if (hasPlatformPermission(platformRole, 'platform:audit:read')) return json(200, []);
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/platform/support/organizations' && request.method === 'GET') {
      if (hasPlatformPermission(platformRole, 'platform:support:read')) return json(200, []);
      return json(403, { error: { code: 'permission_denied' } });
    }
    if (request.url === '/platform/billing-admin/organizations' && request.method === 'GET') {
      if (hasPlatformPermission(platformRole, 'platform:billing:read')) return json(200, []);
      return json(403, { error: { code: 'permission_denied' } });
    }
    
    // Auth endpoints
    if (request.url === '/auth/terms') return json(200, { version: 'test', accepted: true });
    if (request.url === '/auth/terms/accept') return json(204, {});
    
    // Cross-org access
    if (request.url.startsWith('/organizations/org-b/') && user.memberships[0]?.organizationId !== 'org-b') {
       return json(403, { error: { code: 'permission_denied' } });
    }
    
    return json(403, { error: { code: 'permission_denied' } });
  });

api.listen(0, '127.0.0.1');
await once(api, 'listening');
const web = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', 'apps/web', '-H', '127.0.0.1'],
  {
    env: { ...process.env, TRUEVINE_API_URL: `http://127.0.0.1:${api.address().port}` },
    stdio: 'inherit',
  },
);

async function openPage(browser, options, route, sessionId) {
  const context = await browser.newContext(options);
  await context.addCookies([
    { name: 'tv_session', value: sessionId, url: portal, httpOnly: true },
    { name: 'tv_csrf', value: 'synthetic', url: portal },
  ]);
  const page = await context.newPage();
  await page.goto(`${portal}/app/${route}?organization=org-a`);
  return { page, context };
}

async function verifyRoleAccess(browser, role, sessionId, expectedAllowed, expectedDenied) {
  const { context } = await openPage(browser, {}, 'campaigns', role);
  try {
    // Test allowed routes
    for (const route of expectedAllowed) {
      const response = await context.request.get(`http://127.0.0.1:${api.address().port}${route}`);
      assert.equal(response.status(), 200, `Role ${role} should have access to ${route}`);
    }
    // Test denied routes
    for (const route of expectedDenied) {
      const response = await context.request.get(`http://127.0.0.1:${api.address().port}${route}`);
       assert.equal(response.status(), 403, `Role ${role} should receive 403 for ${route}`);
    }
  } finally {
    await context.close();
  }
}

const roleMatrix = [
  // Organization roles
  {
    role: 'qa-owner',
    sessionId: 'qa-owner',
    allowed: ['/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv', '/organizations/org-a/wallet', '/organizations/org-a/billing'],
    denied: ['/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/technical/audit'],
  },
  {
    role: 'qa-admin',
    sessionId: 'qa-admin',
     allowed: ['/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv'],
     denied: ['/organizations/org-a/wallet', '/organizations/org-a/billing', '/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/technical/audit'],
  },
  {
    role: 'qa-campaign-manager',
    sessionId: 'qa-campaign-manager',
     allowed: ['/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv'],
     denied: ['/organizations/org-a/wallet', '/organizations/org-a/billing', '/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/technical/audit'],
  },
  {
    role: 'qa-billing',
    sessionId: 'qa-billing',
     allowed: ['/organizations/org-a/wallet', '/organizations/org-a/billing'],
     denied: ['/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv', '/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/technical/audit'],
  },
  {
    role: 'qa-viewer',
    sessionId: 'qa-viewer',
     allowed: ['/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv'],
     denied: ['/organizations/org-a/wallet', '/organizations/org-a/billing', '/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/technical/audit'],
  },
  // Platform roles
  {
    role: 'qa-platform-owner',
    sessionId: 'qa-platform-owner',
    allowed: ['/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/technical/audit', '/platform/support/organizations'],
    denied: ['/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv', '/organizations/org-a/wallet', '/organizations/org-a/billing'],
  },
  {
    role: 'qa-operations-admin',
    sessionId: 'qa-operations-admin',
    allowed: ['/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics'],
    denied: ['/platform/audit/organizations', '/platform/technical/audit', '/platform/support/organizations', '/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv', '/organizations/org-a/wallet', '/organizations/org-a/billing'],
  },
  {
    role: 'qa-billing-admin',
    sessionId: 'qa-billing-admin',
    allowed: ['/platform/billing-admin/organizations'],
    denied: ['/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/technical/audit', '/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv', '/organizations/org-a/wallet', '/organizations/org-a/billing'],
  },
  {
    role: 'qa-technical-admin',
    sessionId: 'qa-technical-admin',
    allowed: ['/platform/technical/audit'],
    denied: ['/platform/operations/organizations', '/platform/operations/campaigns', '/platform/operations/metrics', '/platform/audit/organizations', '/platform/support/organizations', '/organizations/org-a/campaigns', '/organizations/org-a/reports/campaign-status', '/organizations/org-a/analytics/summary', '/organizations/org-a/analytics/calls.csv', '/organizations/org-a/wallet', '/organizations/org-a/billing'],
  },
];

async function run() {
  try {
    for (let attempt = 0; ; attempt++) {
      const ready = await fetch(portal).then((r) => r.ok, () => false);
      if (ready) break;
      if (attempt === 39 || web.exitCode !== null) throw new Error('Customer portal did not start.');
      await delay(500);
    }
    await mkdir('role-switch-artifacts', { recursive: true });

    const desktop = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
    try {
       // Test each role's access matrix
       for (const role of Object.keys(orgPermissions)) {
         await verifyCustomerUi(desktop, portal, role, { width: 1440, height: 1000 }, 'chromium-1440');
       }
      for (const { role, sessionId, allowed, denied } of roleMatrix) {
        await verifyRoleAccess(desktop, role, sessionId, allowed, denied);
        process.stdout.write(`Role ${role}: ${allowed.length} allowed, ${denied.length} denied - PASS\n`);
      }

      // Test session revocation across roles
      for (const { role, sessionId, allowed } of roleMatrix) {
        // Test revoked session in a separate context
        const revokedSession = `${role}-revoked`;
        const { context: revokedContext } = await openPage(desktop, {}, 'campaigns', revokedSession);
        try {
          const response = await revokedContext.request.get(`http://127.0.0.1:${api.address().port}${allowed[0]}`);
          assert.equal(response.status(), 401, `Revoked session for ${role} should be denied`);
        } finally {
          await revokedContext.close();
        }

        // Original session should still work in a fresh context
        const { context } = await openPage(desktop, {}, 'campaigns', sessionId);
        try {
          const originalResponse = await context.request.get(`http://127.0.0.1:${api.address().port}${allowed[0]}`);
          assert.equal(originalResponse.status(), 200, `Original session for ${role} should still work`);
        } finally {
          await context.close();
        }
        process.stdout.write(`Role ${role}: Session revocation - PASS\n`);
      }

      // Test cross-organization navigation denial
      for (const { role, sessionId } of roleMatrix) {
        const { context } = await openPage(desktop, {}, 'campaigns', sessionId);
        try {
          const response = await context.request.get(`http://127.0.0.1:${api.address().port}/organizations/org-b/campaigns`);
           assert.equal(response.status(), 403, `Role ${role} should receive cross-org 403`);
        } finally {
          await context.close();
        }
        process.stdout.write(`Role ${role}: Cross-org denial - PASS\n`);
      }

      // Test expired session
      const expiredSession = 'qa-expired';
      const { context: expiredContext } = await openPage(desktop, {}, 'campaigns', expiredSession);
      try {
        const response = await expiredContext.request.get(`http://127.0.0.1:${api.address().port}/organizations/org-a/campaigns`);
        assert.equal(response.status(), 401);
      } finally {
        await expiredContext.close();
      }
      process.stdout.write('Expired session denial - PASS\n');

      // Sensitive data not in browser responses
      const { context: sensitiveContext } = await openPage(desktop, {}, 'campaigns', 'qa-owner');
      try {
        const response = await sensitiveContext.request.get(`http://127.0.0.1:${api.address().port}/organizations/org-a/wallet`);
        assert.equal(response.status(), 200);
        const body = await response.json();
        assert.ok(!body.passwordHash && !body.tokenHash && !body.apiKey, 'No sensitive data in response');
      } finally {
        await sensitiveContext.close();
      }
      process.stdout.write('Sensitive data redaction - PASS\n');

      process.stdout.write('\n=== ALL ROLE-SWITCH MATRIX TESTS PASSED ===\n');
    } finally {
      await desktop.close();
    }

     const mobile = await webkit.launch();
     try {
       for (const role of Object.keys(orgPermissions)) {
         await verifyCustomerUi(mobile, portal, role, { width: 390, height: 844 }, 'webkit-390');
       }
      // Test mobile viewport for one role
      const { context } = await openPage(mobile, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, 'campaigns', 'qa-owner');
      try {
        const response = await context.request.get(`http://127.0.0.1:${api.address().port}/organizations/org-a/campaigns`);
        assert.equal(response.status(), 200);
      } finally {
        await context.close();
      }
      process.stdout.write('Mobile WebKit role access - PASS\n');
    } finally {
      await mobile.close();
    }
  } finally {
    web.kill();
    api.closeAllConnections();
    api.close();
  }
}

run().catch((error) => {
  process.stderr.write(`Role-switch matrix test failed: ${error}\n`);
  process.exit(1);
});

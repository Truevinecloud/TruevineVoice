import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const artifacts = 'w1-11-browser-artifacts';
const nextBin = join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
const viewports = [
  { width: 320, height: 568, label: '320px' },
  { width: 390, height: 844, label: '390px' },
  { width: 768, height: 1024, label: '768px' },
  { width: 1024, height: 768, label: '1024px' },
  { width: 1440, height: 900, label: '1440px' },
];

// Minimal fake API for browser verification
const api = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const path = url.pathname;

  function send(status, body) {
    response.statusCode = status;
    response.setHeader('content-type', 'application/json');
    response.setHeader('access-control-allow-origin', '*');
    response.end(JSON.stringify(body ?? {}));
  }

  if (request.method === 'OPTIONS') {
    response.statusCode = 204;
    response.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    response.setHeader('access-control-allow-headers', 'content-type, idempotency-key, authorization');
    response.end();
    return;
  }

  // Web app session endpoint
  if (path === '/me' && request.method === 'GET') {
    return send(200, {
      ok: true,
      me: {
        userId: 'user-1',
        email: 'customer@example.test',
        termsAccepted: true,
        memberships: [
          {
            organizationId: 'org-1',
            organizationSlug: 'acacia-cooperative',
            organizationName: 'Acacia Cooperative',
            organizationStatus: 'ACTIVE',
            role: 'OWNER',
            permissions: [
              'contact:read', 'contact:create', 'contact:update',
              'campaign:read', 'campaign:create',
              'audio:read',
              'reporting:read',
              'organization:read', 'organization:update',
              'member:read', 'member:write',
              'invitation:read', 'invitation:write',
              'billing:read', 'wallet:read',
            ],
          },
        ],
      },
    });
  }

  // Admin platform session endpoint
  if (path === '/me' && request.method === 'GET') {
    return send(200, { platformRole: 'PLATFORM_OWNER' });
  }

  // Web app organization endpoints (empty fixtures)
  if (path.startsWith('/organizations/') && request.method === 'GET') {
    if (path.match(/\/members$/)) return send(200, []);
    if (path.match(/\/invitations$/)) return send(200, []);
    if (path.match(/\/roles/)) return send(200, { roles: [], total: 0 });
    if (path.match(/\/campaigns$/)) return send(200, []);
    if (path.match(/\/reports\/campaign-status$/)) return send(200, { total: 0, byStatus: {} });
    if (path.match(/\/spending-cap$/)) return send(200, { cap: null });
    return send(200, {
      id: 'org-1', name: 'Acacia Cooperative', slug: 'acacia-cooperative',
      status: 'ACTIVE', createdAt: '2026-12-01T09:00:00.000Z',
      campaignCount: 0, ownerEmail: 'customer@example.test',
      businessEmail: 'business@example.test', walletBalances: [],
    });
  }

  // Billing endpoints
  if (path.startsWith('/billing') && request.method === 'GET') {
    return send(200, { balance: '0', transactions: [] });
  }

  if (path === '/auth/sign-out' && request.method === 'POST') {
    return send(200, { ok: true });
  }

  if (path === '/favicon.ico') {
    response.statusCode = 204;
    response.end();
    return;
  }

  send(404, { error: { code: 'not_found', message: 'Fixture route not found.' } });
});

api.listen(0, '127.0.0.1');
await once(api, 'listening');
const apiUrl = `http://127.0.0.1:${api.address().port}`;
console.log(`Fake API listening on ${apiUrl}`);

async function waitForPort(port, label) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.status < 500) return;
    } catch {
      // Server still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Timed out waiting for ${label} on port ${port}`);
}

async function startApp(cwd, port, envOverrides) {
  const proc = spawn(
    process.execPath,
    [nextBin, 'start', '.', '-H', '127.0.0.1', '-p', String(port)],
    {
      cwd: join(process.cwd(), cwd),
      env: { ...process.env, ...envOverrides, PORT: String(port), TRUEVINE_API_URL: apiUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  proc.stderr.pipe(process.stderr);
  proc.stdout.pipe(process.stdout);
  await waitForPort(port, `app on port ${port}`);
  return proc;
}

// Start web app on port 3000
const webProc = await startApp('apps/web', 3000, {
  NODE_ENV: 'production',
});
// Start admin app on port 3002
const adminProc = await startApp('apps/admin', 3002, {
  NODE_ENV: 'production',
});

await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ headless: true });

const failures = [];

async function checkPage(app, port, path, viewportLabel, pageName) {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // Set session cookie for authenticated routes
  if (path.startsWith('/app')) {
    await page.context().addCookies([{
      name: 'tv_session',
      value: 'fake-session-token',
      domain: '127.0.0.1',
      path: '/',
    }]);
  }

  const vp = viewports.find(v => v.label === viewportLabel);
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'networkidle' });

  // Check for overflow
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  if (overflow.scrollWidth > overflow.innerWidth + 1) {
    failures.push(`${app} ${path} ${viewportLabel}: horizontal overflow`);
  }

  // Check for console errors
  if (consoleErrors.length > 0) {
    failures.push(`${app} ${path} ${viewportLabel}: console errors: ${consoleErrors.join('; ')}`);
  }

  // Capture screenshot
  const file = `${artifacts}/${app}-${viewportLabel.replace('px', '')}-${pageName}.png`;
  await page.screenshot({ path: file, fullPage: true });
  console.log(`${app} ${path} ${viewportLabel}: OK`);
  await page.close();
}

async function checkKeyboard(app, port, path) {
  const page = await browser.newPage();
  if (path.startsWith('/app')) {
    await page.context().addCookies([{
      name: 'tv_session',
      value: 'fake-session-token',
      domain: '127.0.0.1',
      path: '/',
    }]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'networkidle' });

  // Check URL didn't redirect unexpectedly
  const url = page.url();
  if (!url.includes(path.split('?')[0])) {
    failures.push(`${app} keyboard: unexpected redirect to ${url}`);
  }

  // Skip-to-content link
  const skipLink = page.locator('a[href="#main-content"]');
  const skipPresent = await skipLink.count() > 0;
  console.log(`${app} skip-to-content present: ${skipPresent}`);
  if (!skipPresent) failures.push(`${app}: skip-to-content link not present`);
  else {
    await skipLink.focus();
    const skipFocused = await page.evaluate(() => document.activeElement?.matches('a[href="#main-content"]'));
    console.log(`${app} skip-to-content focusable: ${skipFocused}`);
    if (!skipFocused) failures.push(`${app}: skip-to-content link not focusable`);
  }

  // Tab navigation
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const activeTag = await page.evaluate(() => document.activeElement?.tagName);
  console.log(`${app} active element after Tab: ${activeTag}`);

  // Check focus visibility
  const focusVisible = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return false;
    const style = window.getComputedStyle(el);
    return style.outlineStyle !== 'none' || style.boxShadow !== 'none';
  });
  console.log(`${app} focus visible after Tab: ${focusVisible}`);

  await page.close();
}

// Run viewport tests for web portal
console.log('\n=== Testing Web Portal ===');
for (const vp of viewports) {
  await checkPage('web', 3000, '/', vp.label, 'home');
}

// Run viewport tests for web app shell
console.log('\n=== Testing Web App Shell ===');
for (const vp of viewports) {
  await checkPage('web-app', 3000, '/app?organization=org-1', vp.label, 'shell');
}

// Run viewport tests for admin portal
console.log('\n=== Testing Admin Portal ===');
for (const vp of viewports) {
  await checkPage('admin', 3002, '/', vp.label, 'shell');
}

// Run keyboard navigation tests
console.log('\n=== Testing Keyboard Navigation ===');
await checkKeyboard('web-app', 3000, '/app?organization=org-1');
await checkKeyboard('admin', 3002, '/');

await browser.close();
webProc.kill();
adminProc.kill();
api.close();

if (failures.length > 0) {
  console.log('\n=== FAILURES ===');
  for (const f of failures) console.log(`- ${f}`);
  process.exit(1);
}
console.log('\n=== ALL W1-11 BROWSER TESTS PASSED ===');

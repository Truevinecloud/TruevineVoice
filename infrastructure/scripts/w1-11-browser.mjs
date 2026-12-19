import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const playwrightModule =
  process.env.PLAYWRIGHT_MODULE ?? join(process.cwd(), 'node_modules', 'playwright', 'index.mjs');
if (!existsSync(playwrightModule)) {
  process.stderr.write(
    'Playwright is not installed. Run npm install before the W1-11 browser test.\n',
  );
  process.exit(1);
}

const { chromium } = await import(pathToFileURL(playwrightModule).href);
const installedBrowserPath = [
  process.env.PLAYWRIGHT_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((candidate) => candidate && existsSync(candidate));
const artifacts = 'w1-11-browser-artifacts';
const nextBin = join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
const viewports = [
  { width: 320, height: 568, label: '320px' },
  { width: 390, height: 844, label: '390px' },
  { width: 768, height: 1024, label: '768px' },
  { width: 1024, height: 768, label: '1024px' },
  { width: 1440, height: 900, label: '1440px' },
];

function sendJson(response, status, body) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json');
  response.setHeader('access-control-allow-origin', '*');
  response.end(JSON.stringify(body ?? {}));
}

// The web app and the admin app use different /me response contracts, so the
// fake API is started twice: once per app.
async function startFakeApi(admin) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      response.statusCode = 204;
      response.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      response.setHeader('access-control-allow-headers', 'content-type, idempotency-key, authorization');
      response.end();
      return;
    }

    if (path === '/me') {
      if (admin) {
        return sendJson(response, 200, { platformRole: 'PLATFORM_OWNER' });
      }
      return sendJson(response, 200, {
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
              'member:invite', 'member:update', 'member:remove',
              'ownership:transfer',
              'invitation:read', 'invitation:write',
              'billing:read', 'wallet:read',
            ],
          },
        ],
      });
    }

    if (admin && path === '/platform/operations/me') {
      return sendJson(response, 200, { platformRole: 'PLATFORM_OWNER' });
    }
    if (admin && path === '/platform/operations/organizations') {
      return sendJson(response, 200, []);
    }
    if (admin && path === '/platform/operations/campaigns') {
      return sendJson(response, 200, []);
    }
    if (admin && path === '/platform/operations/health') {
      return sendJson(response, 200, {
        application: { status: 'ok', dependencies: {} },
        voiceProvider: { status: 'disabled', activeCalls: null },
      });
    }
    if (admin && path === '/platform/operations/metrics') {
      return sendJson(response, 200, {
        timestamp: '2026-12-19T09:00:00.000Z',
        samples: {},
        evaluations: [],
        firing: [],
        recovering: [],
        overallSeverity: 'ok',
      });
    }
    if (admin && path === '/platform/operations/pilot-metrics/report') {
      return sendJson(response, 200, { metrics: {} });
    }

    if (path.startsWith('/organizations/') && request.method === 'GET') {
      if (path.match(/\/wallet$/)) {
        return sendJson(response, 200, {
          currency: 'UGX',
          amountMinor: '0',
          reservedMinor: '0',
          availableMinor: '0',
        });
      }
      if (path.match(/\/billing$/)) {
        return sendJson(response, 200, {
          profile: null,
          topUps: [],
          collectionAvailable: false,
          collectionMessage: 'Billing collection is unavailable in browser fixtures.',
        });
      }
      if (path.match(/\/wallet\/transactions$/)) {
        return sendJson(response, 200, { entries: [], nextCursor: null });
      }
      if (path.match(/\/voice-usage$/)) {
        return sendJson(response, 200, { events: [], nextCursor: null });
      }
      if (path.match(/\/voice-pricing$/)) {
        return sendJson(response, 200, { status: 'UNAVAILABLE' });
      }
      if (path.match(/\/members$/)) return sendJson(response, 200, []);
      if (path.match(/\/invitations$/)) return sendJson(response, 200, []);
      if (path.match(/\/roles/)) return sendJson(response, 200, { roles: [], total: 0 });
      if (path.match(/\/campaigns$/)) return sendJson(response, 200, []);
      if (path.match(/\/reports\/campaign-status$/)) return sendJson(response, 200, { total: 0, byStatus: {} });
      if (path.match(/\/spending-cap$/)) return sendJson(response, 200, { cap: null });
      return sendJson(response, 200, {
        id: 'org-1', name: 'Acacia Cooperative', slug: 'acacia-cooperative',
        status: 'ACTIVE', createdAt: '2026-12-01T09:00:00.000Z',
        campaignCount: 0, ownerEmail: 'customer@example.test',
        businessEmail: 'business@example.test', walletBalances: [],
      });
    }

    if (path.startsWith('/billing') && request.method === 'GET') {
      return sendJson(response, 200, { balance: '0', transactions: [] });
    }

    if (path === '/auth/sign-out' && request.method === 'POST') {
      return sendJson(response, 200, { ok: true });
    }

    if (path === '/favicon.ico') {
      response.statusCode = 204;
      response.end();
      return;
    }

    sendJson(response, 404, { error: { code: 'not_found', message: 'Fixture route not found.' } });
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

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

async function startApp(cwd, port, apiUrl, envOverrides) {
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

async function runCommand(command, args, label) {
  const child = spawn(command, args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell:
      process.platform === 'win32' && command.toLowerCase().endsWith('.cmd')
        ? (process.env.ComSpec ?? 'cmd.exe')
        : false,
  });
  const [code] = await once(child, 'exit');
  if (code !== 0) throw new Error(`${label} failed with exit code ${code}`);
}

async function ensureBuiltApps() {
  const webBuild = join(process.cwd(), 'apps', 'web', '.next', 'BUILD_ID');
  const adminBuild = join(process.cwd(), 'apps', 'admin', '.next', 'BUILD_ID');
  if (existsSync(webBuild) && existsSync(adminBuild)) return;

  const npmCommand = process.env.npm_execpath
    ? process.execPath
    : process.platform === 'win32'
      ? 'npm.cmd'
      : 'npm';
  const npmPrefix = process.env.npm_execpath ? [process.env.npm_execpath] : [];
  await runCommand(npmCommand, [...npmPrefix, 'run', 'build:packages'], 'package build');
  await runCommand(
    npmCommand,
    [...npmPrefix, 'run', 'build', '--workspace', '@truevine/web'],
    'web build',
  );
  await runCommand(
    npmCommand,
    [...npmPrefix, 'run', 'build', '--workspace', '@truevine/admin'],
    'Admin build',
  );
}

await ensureBuiltApps();

const webApi = await startFakeApi(false);
const adminApi = await startFakeApi(true);

// Start web app on port 3000
const webProc = await startApp('apps/web', 3000, webApi.url, {
  NODE_ENV: 'production',
});
// Start admin app on port 3002
const adminProc = await startApp('apps/admin', 3002, adminApi.url, {
  NODE_ENV: 'production',
});

await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(installedBrowserPath ? { executablePath: installedBrowserPath } : {}),
});

const failures = [];

async function checkPage(app, port, path, viewportLabel, pageName) {
  const page = await browser.newPage();
  const consoleErrors = [];
  const failedResponses = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const location = msg.location();
      consoleErrors.push(
        `${msg.text()}${location.url ? ` @ ${location.url}:${location.lineNumber}` : ''}`,
      );
    }
  });
  page.on('response', (response) => {
    if (response.status() >= 400) {
      failedResponses.push(`${response.status()} ${response.url()}`);
    }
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

  const vp = viewports.find((v) => v.label === viewportLabel);
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'networkidle' });

  // Check for overflow
  const overflow = await page.evaluate(() => {
    const doc = globalThis.document;
    return { scrollWidth: doc.documentElement.scrollWidth, innerWidth: globalThis.innerWidth };
  });
  if (overflow.scrollWidth > overflow.innerWidth + 1) {
    failures.push(`${app} ${path} ${viewportLabel}: horizontal overflow`);
  }

  // Check for console errors
  if (consoleErrors.length > 0) {
    failures.push(
      `${app} ${path} ${viewportLabel}: console errors: ${consoleErrors.join('; ')} ` +
        `(responses: ${failedResponses.join('; ')})`,
    );
  }

  // Capture screenshot
  const file = `${artifacts}/${app}-${viewportLabel.replace('px', '')}-${pageName}.png`;
  await page.screenshot({
    path: file,
    fullPage: true,
    animations: 'disabled',
    timeout: 120_000,
  });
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
  if (!skipPresent) {
    failures.push(`${app}: skip-to-content link not present`);
  } else {
    await skipLink.focus();
    const skipFocused = await page.evaluate(() =>
      globalThis.document.activeElement?.matches('a[href="#main-content"]'),
    );
    if (!skipFocused) failures.push(`${app}: skip-to-content link not focusable`);
  }
  if (await page.locator('#main-content').count() === 0) {
    failures.push(`${app}: skip-to-content target not present`);
  }

  // Tab must move focus off the skip link to the next focusable element.
  await page.keyboard.press('Tab');
  const afterTab = await page.evaluate(() => globalThis.document.activeElement?.tagName);
  if (afterTab === 'BODY' || afterTab === undefined) {
    failures.push(`${app} keyboard: Tab did not move focus`);
  }

  // The focused element must be rendered (visible).
  const focusVisible = await page.evaluate(() => {
    const el = globalThis.document.activeElement;
    if (!el) return false;
    return el.getClientRects().length > 0;
  });
  if (!focusVisible) failures.push(`${app} keyboard: focused element is not visible`);

  await page.close();
}

async function checkMobileNavigation(app, port, path, toggleSelector, sidebarSelector, closeSelector) {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  if (path.startsWith('/app')) {
    await page.context().addCookies([{
      name: 'tv_session',
      value: 'fake-session-token',
      domain: '127.0.0.1',
      path: '/',
    }]);
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'networkidle' });

  const toggle = page.locator(toggleSelector);
  if (await toggle.count() === 0) {
    failures.push(`${app} mobile navigation: toggle not present`);
    await page.close();
    return;
  }
  await toggle.click();
  const sidebar = page.locator(sidebarSelector);
  if (await sidebar.getAttribute('role') !== 'dialog') {
    failures.push(`${app} mobile navigation: open sidebar is not a dialog`);
  }
  if (await sidebar.getAttribute('aria-modal') !== 'true') {
    failures.push(`${app} mobile navigation: dialog is missing aria-modal`);
  }
  if (!((await sidebar.getAttribute('aria-label')) ?? '').trim()) {
    failures.push(`${app} mobile navigation: dialog is missing an accessible label`);
  }
  if ((await toggle.getAttribute('aria-controls')) !== (await sidebar.getAttribute('id'))) {
    failures.push(`${app} mobile navigation: toggle aria-controls does not target the drawer`);
  }
  const close = page.locator(closeSelector);
  const closeLabel = (
    (await close.getAttribute('aria-label')) ?? (await close.textContent()) ?? ''
  ).trim();
  if (!closeLabel) failures.push(`${app} mobile navigation: close control has no accessible name`);
  const closeFocused = await close.evaluate((element) => globalThis.document.activeElement === element);
  if (!closeFocused) failures.push(`${app} mobile navigation: close control did not receive focus`);

  const focusable = sidebar.locator(
    'a[href], button:not(:disabled):not(.sidebar-collapse-button), select:not(:disabled)',
  );
  const focusableCount = await focusable.count();
  if (focusableCount < 2) {
    failures.push(`${app} mobile navigation: insufficient focusable controls for a trap`);
  } else {
    const first = focusable.first();
    const last = focusable.last();
    await last.focus();
    await page.keyboard.press('Tab');
    if (!(await first.evaluate((element) => globalThis.document.activeElement === element))) {
      failures.push(`${app} mobile navigation: forward Tab escaped the drawer`);
    }
    await first.focus();
    await page.keyboard.press('Shift+Tab');
    if (!(await last.evaluate((element) => globalThis.document.activeElement === element))) {
      failures.push(`${app} mobile navigation: reverse Tab escaped the drawer`);
    }
  }

  await page.keyboard.press('Escape');
  if (await sidebar.getAttribute('role') === 'dialog') {
    failures.push(`${app} mobile navigation: Escape did not close the drawer`);
  }
  if (!(await toggle.evaluate((element) => globalThis.document.activeElement === element))) {
    failures.push(`${app} mobile navigation: focus was not restored to the toggle`);
  }
  if (consoleErrors.length > 0) {
    failures.push(`${app} mobile navigation: console errors: ${consoleErrors.join('; ')}`);
  }
  await page.close();
}

// Run viewport tests for web portal
for (const vp of viewports) {
  await checkPage('web', 3000, '/', vp.label, 'home');
}

// Run viewport tests for web app shell
for (const vp of viewports) {
  await checkPage('web-app', 3000, '/app?organization=org-1', vp.label, 'shell');
}

// Run viewport tests for admin portal
for (const vp of viewports) {
  await checkPage('admin', 3002, '/admin', vp.label, 'shell');
}

// Run keyboard navigation tests
await checkKeyboard('web', 3000, '/');
await checkKeyboard('web-app', 3000, '/app?organization=org-1');
await checkKeyboard('admin', 3002, '/admin');
await checkMobileNavigation(
  'web-app',
  3000,
  '/app?organization=org-1',
  '.mobile-menu-button',
  '#app-sidebar',
  '.sidebar-mobile-close',
);
await checkMobileNavigation(
  'admin',
  3002,
  '/admin',
  '.platform-mobile-header .platform-shell-toggle',
  '#platform-sidebar',
  '.platform-sidebar-close',
);

await browser.close();
webProc.kill();
adminProc.kill();
await webApi.close();
await adminApi.close();

if (failures.length > 0) {
  process.stderr.write(`FAILURES:\n${failures.map((f) => `- ${f}`).join('\n')}\n`);
  process.exit(1);
}

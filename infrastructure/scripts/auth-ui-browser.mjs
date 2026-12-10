import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

assert.equal(
  process.env.GITHUB_ACTIONS,
  'true',
  'Run auth UI browser verification on a disposable GitHub runner.',
);

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const portal = 'http://127.0.0.1:3000';
const adminPortal = 'http://127.0.0.1:3100';
const artifacts = 'auth-ui-artifacts';

let registrationEnabled = true;

function json(status, body) {
  return { status, body: JSON.stringify(body) };
}

/** Synthetic API: unauthenticated everywhere, registration gate toggleable. */
const api = createServer((request, response) => {
  const send = ({ status, body }) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(body);
  };
  const url = request.url ?? '';

  if (url === '/auth/registration-availability' && request.method === 'GET') {
    return send(json(200, { registrationEnabled }));
  }
  if (url === '/auth/csrf') {
    response.writeHead(204, { 'set-cookie': 'tv_csrf=synthetic; Path=/' });
    return response.end();
  }
  if (url === '/me') return send(json(200, { platformRole: null }));
  if (url.startsWith('/platform/operations/me')) {
    return send(json(401, { error: { code: 'unauthenticated' } }));
  }
  if (url.startsWith('/auth/me')) {
    return send(json(401, { error: { code: 'unauthenticated' } }));
  }
  return send(json(403, { error: { code: 'permission_denied' } }));
});

api.listen(0, '127.0.0.1');
await once(api, 'listening');
const apiUrl = `http://127.0.0.1:${api.address().port}`;

const web = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', 'apps/web', '-H', '127.0.0.1', '-p', '3000'],
  { env: { ...process.env, TRUEVINE_API_URL: apiUrl }, stdio: 'ignore' },
);
const admin = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', 'apps/admin', '-H', '127.0.0.1', '-p', '3100'],
  { env: { ...process.env, TRUEVINE_API_URL: apiUrl }, stdio: 'ignore' },
);

async function waitForPage(url, label) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      // Server not listening yet.
    }
    await delay(1_000);
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

await mkdir(artifacts, { recursive: true });

const browser = await chromium.launch();
try {
  await waitForPage(`${portal}/sign-in`, 'web app');
  await waitForPage(`${adminPortal}/admin`, 'admin app');

  const viewports = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'tablet', width: 768, height: 1024 },
    { name: 'mobile', width: 390, height: 844 },
    { name: 'small-mobile', width: 320, height: 568 },
  ];

  for (const viewport of viewports) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
    });
    try {
      const page = await context.newPage();
      const consoleErrors = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => consoleErrors.push(String(error)));

      await page.goto(`${portal}/sign-in`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=Welcome back');

      // Social icons stay compact (the original defect rendered them ~200px).
      const iconBoxes = await page.evaluate(() => {
        return [...globalThis.document.querySelectorAll('button')]
          .filter((button) => (button.textContent ?? '').includes('Continue with'))
          .flatMap((button) => [...button.querySelectorAll('svg')])
          .map((svg) => {
            const rect = svg.getBoundingClientRect();
            return { width: rect.width, height: rect.height };
          });
      });
      assert.equal(iconBoxes.length, 2, `${viewport.name}: expected two social icons`);
      for (const box of iconBoxes) {
        assert.ok(
          box.width >= 18 && box.width <= 22 && box.height >= 18 && box.height <= 22,
          `${viewport.name}: social icon out of 18-22px range: ${JSON.stringify(box)}`,
        );
      }

      // Social buttons are compact full-width rows, 44-48px tall.
      const buttonBoxes = await page.evaluate(() => {
        return [...globalThis.document.querySelectorAll('button')].filter((button) =>
          (button.textContent ?? '').includes('Continue with'),
        ).map((button) => {
          const rect = button.getBoundingClientRect();
          return { width: rect.width, height: rect.height, disabled: button.disabled };
        });
      });
      assert.equal(buttonBoxes.length, 2, `${viewport.name}: expected two social buttons`);
      for (const box of buttonBoxes) {
        assert.ok(
          box.height >= 44 && box.height <= 50,
          `${viewport.name}: social button height out of range: ${JSON.stringify(box)}`,
        );
        assert.equal(box.disabled, true, `${viewport.name}: social button must stay disabled`);
      }

      // No horizontal overflow at any viewport.
      const overflow = await page.evaluate(() => ({
        scrollWidth: globalThis.document.documentElement.scrollWidth,
        innerWidth: globalThis.window.innerWidth,
      }));
      assert.ok(
        overflow.scrollWidth <= overflow.innerWidth + 1,
        `${viewport.name}: horizontal overflow ${JSON.stringify(overflow)}`,
      );

      // Create Account navigation is prominent and points at /sign-up.
      const createLink = page.getByRole('link', { name: 'Create an account' });
      await createLink.waitFor();
      assert.equal(await createLink.getAttribute('href'), '/sign-up');

      // Password visibility toggle works.
      await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
      await page.getByRole('button', { name: 'Show password' }).click();
      await page.waitForFunction(
        () => globalThis.document.querySelector('#password')?.type === 'text',
        null,
        { timeout: 5_000 },
      );
      assert.equal(
        await page.getByLabel('Password', { exact: true }).getAttribute('type'),
        'text',
        `${viewport.name}: password should become visible after toggle`,
      );

      assert.deepEqual(
        consoleErrors.filter((text) => !text.includes('favicon')),
        [],
        `${viewport.name}: unexpected console errors`,
      );

      await page.screenshot({ path: `${artifacts}/sign-in-${viewport.name}.png`, fullPage: true });

      // Registration enabled: the form renders with all fields.
      registrationEnabled = true;
      await page.goto(`${portal}/sign-up`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=Create your account');
      await page.getByLabel('Organization name').waitFor();
      await page.screenshot({ path: `${artifacts}/sign-up-${viewport.name}.png`, fullPage: true });

      // Registration disabled: unavailable state, no misleading form.
      registrationEnabled = false;
      await page.goto(`${portal}/sign-up`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=Registration is not available yet');
      assert.equal(
        await page.getByLabel('Organization name').count(),
        0,
        `${viewport.name}: registration form must not render while disabled`,
      );
      await page.screenshot({
        path: `${artifacts}/sign-up-unavailable-${viewport.name}.png`,
        fullPage: true,
      });
    } finally {
      await context.close();
    }
  }

  // Admin: dedicated sign-in, no operations shell before authentication.
  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await adminContext.newPage();
    await page.goto(`${adminPortal}/admin`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Platform Administration');
    // The shell renders first, then swaps to the bare layout once its
    // session check completes with no platform role.
    await page.waitForFunction(
      () => globalThis.document.querySelector('.platform-sidebar') === null,
      null,
      { timeout: 15_000 },
    );
    assert.equal(
      await page.locator('.platform-sidebar').count(),
      0,
      'admin sidebar must not render before authentication',
    );
    assert.equal(
      await page.locator('.platform-mobile-header').count(),
      0,
      'admin mobile header must not render before authentication',
    );
    await page.getByLabel('Email').fill('owner@example.invalid');
    await page.getByLabel('Password', { exact: true }).fill('synthetic-password');
    await page.getByRole('button', { name: 'Show password' }).click();
    await page.waitForFunction(
      () => globalThis.document.querySelector('#platform-password')?.type === 'text',
      null,
      { timeout: 5_000 },
    );
    assert.equal(
      await page.getByLabel('Password', { exact: true }).getAttribute('type'),
      'text',
      'admin password should become visible after toggle',
    );
    await page.screenshot({ path: `${artifacts}/admin-sign-in-desktop.png`, fullPage: true });

    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const mobilePage = await mobileContext.newPage();
      await mobilePage.goto(`${adminPortal}/admin`, { waitUntil: 'domcontentloaded' });
      await mobilePage.waitForSelector('text=Platform Administration');
      await mobilePage.waitForFunction(
        () => globalThis.document.querySelector('.platform-sidebar') === null,
        null,
        { timeout: 15_000 },
      );
      const overflow = await mobilePage.evaluate(() => ({
        scrollWidth: globalThis.document.documentElement.scrollWidth,
        innerWidth: globalThis.window.innerWidth,
      }));
      assert.ok(
        overflow.scrollWidth <= overflow.innerWidth + 1,
        `admin mobile: horizontal overflow ${JSON.stringify(overflow)}`,
      );
      await mobilePage.screenshot({
        path: `${artifacts}/admin-sign-in-mobile.png`,
        fullPage: true,
      });
    } finally {
      await mobileContext.close();
    }
  } finally {
    await adminContext.close();
  }

  process.stdout.write('PASS auth UI browser verification\n');
} finally {
  await browser.close().catch(() => undefined);
  web.kill('SIGTERM');
  admin.kill('SIGTERM');
  api.close();
}

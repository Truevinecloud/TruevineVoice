import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

assert.equal(
  process.env.GITHUB_ACTIONS,
  'true',
  'Run Admin organization browser verification on a disposable GitHub runner.',
);

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const adminOrigin = 'http://127.0.0.1:3100';
const initialOrganizationId = '11111111-1111-4111-8111-111111111111';
const createdOrganizationId = '22222222-2222-4222-8222-222222222222';
const initialInvitationId = '33333333-3333-4333-8333-333333333333';
const createdInvitationId = '44444444-4444-4444-8444-444444444444';
const artifacts = 'admin-organizations-browser-artifacts';
const calls = [];

const state = {
  organizations: [
    {
      id: initialOrganizationId,
      name: 'Acacia Cooperative',
      slug: 'acacia-cooperative',
      status: 'ACTIVE',
      createdAt: '2026-12-01T09:00:00.000Z',
      campaignCount: 2,
      ownerEmail: 'owner@example.test',
      businessEmail: 'business@example.test',
      walletBalances: [{ currency: 'UGX', amountMinor: '8000' }],
    },
  ],
  invitations: [
    {
      organizationId: initialOrganizationId,
      organizationName: 'Acacia Cooperative',
      id: initialInvitationId,
      email: 'pending-owner@example.test',
      role: 'OWNER',
      createdAt: '2026-12-01T09:00:00.000Z',
      expiresAt: '2026-12-08T09:00:00.000Z',
      acceptedAt: null,
      revokedAt: null,
      status: 'pending',
    },
  ],
  billingProfiles: new Map(),
  onboardingKeys: new Set(),
};

function send(response, status, body) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function organizationDetail(organization) {
  return {
    organization: {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      status: organization.status,
      createdAt: organization.createdAt,
      updatedAt: organization.createdAt,
      suspendedAt: organization.status === 'SUSPENDED' ? '2026-12-16T10:00:00.000Z' : null,
      memberCount: organization.ownerEmail ? 1 : 0,
      campaignCount: organization.campaignCount,
    },
    members: organization.ownerEmail
      ? [
          {
            userId: 'owner-user',
            email: organization.ownerEmail,
            role: 'OWNER',
            joinedAt: organization.createdAt,
          },
        ]
      : [],
    memberCount: organization.ownerEmail ? 1 : 0,
  };
}

const api = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const path = url.pathname;

  if (request.method === 'GET' && path === '/me')
    return send(response, 200, { platformRole: 'PLATFORM_OWNER' });
  if (request.method === 'GET' && path === '/platform/operations/organizations')
    return send(response, 200, state.organizations);
  if (request.method === 'GET' && path === '/platform/operations/invitations')
    return send(response, 200, state.invitations);
  if (request.method === 'GET' && path === '/platform/operations/owner-candidates') {
    const email = url.searchParams.get('email');
    return send(
      response,
      200,
      email === 'existing-owner@example.test'
        ? [
            {
              id: 'existing-user',
              email,
              firstName: 'Existing',
              lastName: 'Owner',
              organizations: [{ name: 'Acacia Cooperative', role: 'VIEWER' }],
            },
          ]
        : [],
    );
  }

  const detailMatch = path.match(/^\/platform\/support\/organizations\/([0-9a-f-]+)$/i);
  if (request.method === 'GET' && detailMatch) {
    const organization = state.organizations.find((item) => item.id === detailMatch[1]);
    return organization
      ? send(response, 200, organizationDetail(organization))
      : send(response, 404, {});
  }

  const organizationMatch = path.match(
    /^\/platform\/operations\/organizations\/([0-9a-f-]+)(?:\/(suspend|reactivate|archive|restore))?$/i,
  );
  if (organizationMatch) {
    const organization = state.organizations.find((item) => item.id === organizationMatch[1]);
    if (!organization)
      return send(response, 404, { error: { message: 'Organization not found.' } });
    const action = organizationMatch[2];
    if (request.method === 'PATCH' && !action) {
      const body = await readJson(request);
      calls.push({ method: request.method, path, body });
      organization.name = body.name;
      return send(response, 200, organization);
    }
    if (request.method === 'POST' && action) {
      const body = await readJson(request);
      calls.push({ method: request.method, path, body });
      organization.status =
        action === 'suspend'
          ? 'SUSPENDED'
          : action === 'reactivate'
            ? 'ACTIVE'
            : action === 'archive'
              ? 'ARCHIVED'
              : (body.status ?? 'SUSPENDED');
      return send(response, 200, {
        organizationId: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        changeResult: 'changed',
      });
    }
  }

  const invitationMatch = path.match(
    /^\/platform\/operations\/invitations\/([0-9a-f-]+)\/([0-9a-f-]+)\/(resend|revoke)$/i,
  );
  if (request.method === 'POST' && invitationMatch) {
    const invitation = state.invitations.find(
      (item) => item.organizationId === invitationMatch[1] && item.id === invitationMatch[2],
    );
    if (!invitation) return send(response, 404, {});
    calls.push({ method: request.method, path });
    if (invitationMatch[3] === 'revoke') {
      invitation.status = 'revoked';
      invitation.revokedAt = '2026-12-16T10:00:00.000Z';
      return send(response, 200, { ok: true });
    }
    return send(response, 200, { invitationStatus: 'sent' });
  }

  if (request.method === 'POST' && path === '/platform/operations/organizations/onboard') {
    const body = await readJson(request);
    const idempotencyKey = request.headers['idempotency-key'];
    calls.push({ method: request.method, path, body, idempotencyKey });
    assert.ok(idempotencyKey, 'onboarding must send an Idempotency-Key');
    assert.equal(body.currency, 'UGX', 'onboarding currency must remain fixed to UGX');
    if (state.onboardingKeys.has(idempotencyKey)) {
      return send(response, 409, {
        error: { code: 'onboarding_already_submitted', message: 'Already submitted.' },
      });
    }
    state.onboardingKeys.add(idempotencyKey);
    const organization = {
      id: createdOrganizationId,
      name: body.organizationName,
      slug: 'disposable-browser-tenant',
      status: 'PENDING_ACTIVATION',
      createdAt: '2026-12-16T10:00:00.000Z',
      campaignCount: 0,
      ownerEmail: body.ownerEmail,
      businessEmail: body.businessEmail,
      walletBalances: [],
    };
    state.organizations.unshift(organization);
    state.billingProfiles.set(createdOrganizationId, {
      name: body.billingName,
      email: body.billingEmail,
      address: body.billingAddress,
    });
    state.invitations.unshift({
      organizationId: createdOrganizationId,
      organizationName: organization.name,
      id: createdInvitationId,
      email: body.ownerEmail,
      role: 'OWNER',
      createdAt: organization.createdAt,
      expiresAt: '2026-12-23T10:00:00.000Z',
      acceptedAt: null,
      revokedAt: null,
      status: 'pending',
    });
    return send(response, 200, {
      organizationId: createdOrganizationId,
      organizationName: organization.name,
      invitationId: createdInvitationId,
      invitationStatus: 'sent',
      expiresAt: '2026-12-23T10:00:00.000Z',
    });
  }

  if (path === '/auth/terms') {
    response.statusCode = 204;
    response.setHeader('set-cookie', 'tv_csrf=synthetic; Path=/');
    return response.end();
  }
  send(response, 404, { error: { code: 'not_found', message: 'Fixture route not found.' } });
});

api.listen(0, '127.0.0.1');
await once(api, 'listening');
const apiUrl = `http://127.0.0.1:${api.address().port}`;

const admin = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'start', 'apps/admin', '-H', '127.0.0.1', '-p', '3100'],
  {
    env: { ...process.env, TRUEVINE_API_URL: apiUrl },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
admin.stderr.pipe(process.stderr);

async function waitForPage(url, label) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return;
    } catch {
      // The production server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch();

async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: globalThis.document.documentElement.scrollWidth,
    innerWidth: globalThis.window.innerWidth,
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.innerWidth + 1,
    `${label}: horizontal overflow ${JSON.stringify(overflow)}`,
  );
}

async function fillOnboarding(page) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Organization name', { exact: false }).fill('Disposable Browser Tenant');
  await dialog
    .getByLabel('Business email', { exact: false })
    .fill('business-disposable@example.test');
  await dialog.getByLabel('Business address', { exact: false }).fill('Kampala');
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await dialog.getByLabel('Owner email', { exact: false }).fill('existing-owner@example.test');
  await dialog.getByRole('button', { name: 'Check existing user', exact: true }).click();
  await dialog.getByText('An existing account was found.', { exact: false }).waitFor();
  await dialog.getByRole('button', { name: 'Select existing account', exact: true }).click();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await dialog.getByLabel('Billing name', { exact: false }).fill('Disposable Billing');
  await dialog
    .getByLabel('Billing email', { exact: false })
    .fill('billing-disposable@example.test');
  await dialog.getByLabel('Billing address', { exact: false }).fill('Kampala billing address');
}

await waitForPage(`${adminOrigin}/admin/organizations`, 'Admin organizations page');

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const consoleErrors = [];
  page.on('console', (entry) => {
    if (entry.type() === 'error' && !entry.text().includes('favicon'))
      consoleErrors.push(entry.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));

  await context.addCookies([
    { name: 'tv_session', value: 'synthetic', url: adminOrigin },
    { name: 'tv_csrf', value: 'synthetic', url: adminOrigin },
  ]);
  await page.goto(`${adminOrigin}/admin/organizations`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Organizations', exact: true }).waitFor();
  await page.getByText('Acacia Cooperative', { exact: true }).first().waitFor();
  await assertNoOverflow(page, '1440px organizations page');
  await page.screenshot({ path: `${artifacts}/organizations-desktop.png`, fullPage: true });

  // Client-side validation must run before any onboarding request.
  await page.getByRole('button', { name: 'Onboard Customer', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Onboard customer', exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await dialog.getByText('Organization name is required.', { exact: true }).waitFor();
  assert.equal(
    calls.filter((call) => call.path === '/platform/operations/organizations/onboard').length,
    0,
    'invalid onboarding must not submit',
  );
  await fillOnboarding(page);
  await page.screenshot({ path: `${artifacts}/onboarding-step-3-desktop.png`, fullPage: true });
  await dialog.getByRole('button', { name: 'Create and invite owner', exact: true }).click();
  await page
    .getByText('Organization "Disposable Browser Tenant" was created.', { exact: false })
    .waitFor();
  await page.getByText('Disposable Browser Tenant', { exact: true }).first().waitFor();
  assert.equal(state.invitations[0].status, 'pending');
  assert.deepEqual(state.billingProfiles.get(createdOrganizationId), {
    name: 'Disposable Billing',
    email: 'billing-disposable@example.test',
    address: 'Kampala billing address',
  });
  assert.equal(state.invitations[0].email, 'existing-owner@example.test');
  assert.equal(state.invitations[0].role, 'OWNER');

  // Every responsive target gets a real layout assertion and a screenshot at
  // the most useful mobile/tablet/desktop breakpoints.
  for (const width of [320, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 960 });
    await page.goto(`${adminOrigin}/admin/organizations`, { waitUntil: 'networkidle' });
    const organizationSurface =
      width <= 900
        ? page.locator('.organization-mobile-list')
        : page.locator('.organization-table-wrap');
    await organizationSurface
      .getByText('Disposable Browser Tenant', { exact: true })
      .waitFor();
    await assertNoOverflow(page, `${width}px organizations page`);
    if (width <= 900)
      assert.equal(await page.locator('.organization-mobile-list').isVisible(), true);
    if ([320, 390, 1440].includes(width))
      await page.screenshot({ path: `${artifacts}/organizations-${width}.png`, fullPage: true });
  }

  // Modal focus management and mobile action layout.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Onboard Customer', exact: true }).click();
  const mobileDialog = page.getByRole('dialog');
  assert.equal(
    await mobileDialog.evaluate((node) => node.contains(node.ownerDocument.activeElement)),
    true,
  );
  assert.ok(
    await mobileDialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
    '390px onboarding modal must not overflow horizontally',
  );
  await page.screenshot({ path: `${artifacts}/onboarding-mobile.png`, fullPage: true });
  await page.keyboard.press('Escape');
  await mobileDialog.waitFor({ state: 'hidden' });

  // Detail view, edit modal, and invitation navigation use the same live API
  // proxy as the organizations page.
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(`${adminOrigin}/admin/organizations`, { waitUntil: 'networkidle' });
  await page
    .locator('.organization-table')
    .getByRole('link', { name: 'View', exact: true })
    .first()
    .click();
  await page.getByRole('heading', { name: 'Disposable Browser Tenant', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Edit organization', exact: true }).click();
  const editDialog = page.getByRole('dialog');
  await editDialog
    .getByLabel('Organization name', { exact: false })
    .fill('Disposable Browser Tenant Edited');
  await editDialog.getByLabel('Reason', { exact: false }).fill('Browser regression verification');
  await editDialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await page.getByText('Disposable Browser Tenant Edited', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Invitations', exact: true }).click();
  await page.getByText('Disposable Browser Tenant Edited', { exact: true }).waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `${adminOrigin}/admin/organizations/${createdOrganizationId}`,
    { waitUntil: 'networkidle' },
  );
  await page.getByRole('heading', { name: 'Disposable Browser Tenant Edited', exact: true }).waitFor();
  await assertNoOverflow(page, '390px organization details page');
  await page.screenshot({
    path: `${artifacts}/organization-details-mobile.png`,
    fullPage: true,
  });

  await page.setViewportSize({ width: 1111, height: 778 });
  await page.goto(`${adminOrigin}/admin/organizations/invitations`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Invitation directory', exact: true }).waitFor();
  const invitationTableWrap = page.locator('.invitation-table-wrap');
  const invitationOverflow = await invitationTableWrap.evaluate((node) => ({
    clientWidth: node.clientWidth,
    scrollWidth: node.scrollWidth,
  }));
  assert.ok(
    invitationOverflow.scrollWidth <= invitationOverflow.clientWidth + 1,
    `1111px invitation directory must not horizontally overflow ${JSON.stringify(invitationOverflow)}`,
  );
  await page.getByRole('button', { name: 'Resend', exact: true }).first().click();
  const invitationDialog = page.getByRole('dialog');
  await invitationDialog.getByRole('button', { name: 'Resend invitation', exact: true }).click();
  await page.getByText('Invitation sent', { exact: false }).waitFor();

  // Lifecycle actions are exercised against the in-memory disposable fixture;
  // production records are never involved.
  await page.goto(`${adminOrigin}/admin/organizations`, { waitUntil: 'networkidle' });
  const organizationTable = page.locator('.organization-table');
  await organizationTable.getByRole('button', { name: 'Suspend', exact: true }).first().click();
  let lifecycleDialog = page.getByRole('dialog');
  await lifecycleDialog
    .getByLabel('Justification', { exact: false })
    .fill('Browser lifecycle verification');
  await lifecycleDialog.getByRole('button', { name: 'Suspend', exact: true }).click();
  await page.getByText('was suspended', { exact: false }).waitFor();
  await organizationTable.getByRole('button', { name: 'Reactivate', exact: true }).first().click();
  lifecycleDialog = page.getByRole('dialog');
  await lifecycleDialog
    .getByLabel('Justification', { exact: false })
    .fill('Browser lifecycle verification');
  await lifecycleDialog.getByRole('button', { name: 'Reactivate', exact: true }).click();
  await page.getByText('was reactivated', { exact: false }).waitFor();

  assert.deepEqual(consoleErrors, [], 'unexpected Admin organization console errors');
  assert.ok(
    calls.some((call) => call.path === '/platform/operations/organizations/onboard'),
    'onboarding request was not observed',
  );
  assert.ok(
    calls.some((call) => call.path.endsWith('/resend')),
    'invitation resend request was not observed',
  );
  assert.ok(
    calls.some((call) => call.path.endsWith('/suspend')),
    'organization suspension request was not observed',
  );
  await context.close();
  process.stdout.write('PASS Admin organization browser verification\n');
} finally {
  await browser.close().catch(() => undefined);
  admin.kill('SIGTERM');
  api.close();
}

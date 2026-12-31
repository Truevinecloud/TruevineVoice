import assert from 'node:assert/strict';
import { expect } from 'playwright/test';

// Presentation fixtures only. Real authorization is tested through the Nest
// controllers/guards in customer-role-http.spec.ts and PostgreSQL E2E suites.
const createdAt = '2026-12-01T00:00:00.000Z';
const totals = {
  attempts: 0, answered: 0,
  statusCounts: Object.fromEntries(
    ['QUEUED', 'DIALING', 'RINGING', 'ANSWERED', 'COMPLETED', 'FAILED', 'BUSY',
      'NO_ANSWER', 'CANCELLED', 'TIMEOUT'].map((state) => [state, 0]),
  ),
  spend: { amountMinor: '0', currency: 'UGX' },
};
const analytics = {
  organizationId: 'org-a', totals,
  reconciliation: { status: 'RECONCILED', usageEvents: 0, ledgerEntries: 0 },
  filters: { from: null, to: null, campaignIds: [] },
};
export const customerFixtures = {
  '': { permission: 'organization:read', value: { id: 'org-a', name: 'Synthetic RBAC Workspace', slug: 'rbac-test' } },
  '/campaigns': { permission: 'campaign:read', value: [{
    id: 'campaign-1', name: 'Synthetic RBAC draft', status: 'DRAFT',
    createdAt, updatedAt: createdAt, audienceGroupIds: [], audioAssetId: null,
    scheduledAt: null, retryMaxAttempts: 1, retryDelayMinutes: 5,
  }] },
  '/contacts': { permission: 'contact:read', value: { items: [], nextCursor: null } },
  '/contacts/stats': { permission: 'contact:read', value: { total: 0, active: 0, suppressed: 0, consented: 0 } },
  '/contact-groups': { permission: 'contact:read', value: [] },
  '/audio-assets': { permission: 'audio:read', value: [] },
  '/audio-assets/voices': { permission: 'audio:read', value: { available: false, storageAvailable: true, voices: [] } },
  '/audio-assets/quota': { permission: 'audio:read', value: {
    currentTotalBytes: 0, currentFileCount: 0, maxTotalBytes: 104857600,
    maxSingleFileBytes: 10485760, maxFiles: 100,
  } },
  '/members': { permission: 'member:read', value: [{
    userId: 'synthetic-other-viewer', email: 'viewer@example.invalid', role: 'VIEWER', joinedAt: createdAt,
  }] },
  '/invitations': { permission: 'invitation:read', value: [] },
  '/roles': { permission: 'organization:update', value: { system: [], custom: [] } },
  '/reports/campaign-status': { permission: 'reporting:read', value: { total: 1, draft: 1, active: 0, completed: 0 } },
  '/analytics/summary': { permission: 'reporting:read', value: analytics },
  '/analytics/campaigns': { permission: 'reporting:read', value: { ...analytics, campaigns: [] } },
  '/analytics/calls': { permission: 'reporting:read', value: {
    ...analytics, page: 1, pageSize: 20, total: 0, totalPages: 0, items: [],
  } },
  '/wallet': { permission: 'wallet:read', value: {
    currency: 'UGX', amountMinor: '0', availableMinor: '0', reservedMinor: '0',
  } },
  '/wallet/transactions': { permission: 'wallet:read', value: { entries: [], nextCursor: null } },
  '/billing': { permission: 'billing:read', value: {
    profile: { name: 'Synthetic RBAC Workspace', email: 'billing@example.invalid', address: 'Test only' },
    topUps: [], collectionAvailable: false, collectionMessage: 'Synthetic acceptance only; no payment collection.',
  } },
  '/voice-usage': { permission: 'billing:read', value: { events: [], nextCursor: null } },
  '/voice-pricing': { permission: 'billing:read', value: { status: 'UNAVAILABLE' } },
};

// Independent approved UI expectations, not calculated by the fixture API.
const managers = ['OWNER', 'ADMIN', 'CAMPAIGN_MANAGER'];
const administrators = ['OWNER', 'ADMIN'];
const readers = [...managers, 'VIEWER'];
const all = [...readers, 'BILLING'];
const surfaces = [
  { route: 'contacts', label: 'Contacts', roles: managers, denial: 'You do not have access to contacts' },
  { route: 'contact-groups', label: 'Contact Groups', heading: 'Contact groups', roles: managers, denial: 'You do not have access to contact groups' },
  { route: 'campaigns', label: 'Campaigns', roles: readers, denial: 'You do not have campaign access' },
  { route: 'audio', label: 'Audio Library', roles: readers, denial: 'You do not have audio access' },
  { route: 'reports', label: 'Reports', roles: readers, denial: 'You do not have reporting access' },
  { route: 'settings', label: 'Organization Settings', heading: 'Organization settings', roles: all },
  { route: 'team', label: 'Team Members', roles: ['OWNER', 'ADMIN', 'VIEWER'], denial: 'You do not have permission to view members' },
  { route: 'invitations', label: 'Invitations', roles: administrators, denial: 'Your role cannot view invitations' },
  { route: 'roles', label: 'Roles & Permissions', roles: administrators, denial: 'You do not have permission to manage roles' },
  { route: 'billing', label: 'Billing', roles: ['OWNER', 'BILLING'], denial: 'You do not have billing access' },
  { route: 'account', label: 'My Profile', roles: all },
];

async function control(page, kind, name, allowed) {
  const locator = page.getByRole(kind, { name, exact: true });
  if (allowed) {
    // Empty-state and header affordances may expose the same action twice.
    // Require every rendered affordance to work, rather than assuming one.
    await expect(locator.first()).toBeVisible();
    for (const affordance of await locator.all()) {
      await expect(affordance).toBeVisible();
      await expect(affordance).toBeEnabled();
    }
  } else await expect(locator).toHaveCount(0);
}

export async function verifyCustomerUi(browser, portal, role, viewport, engine) {
  const context = await browser.newContext({ viewport });
  const session = `qa-${role.toLowerCase().replaceAll('_', '-')}`;
  await context.addCookies([
    { name: 'tv_session', value: session, url: portal, httpOnly: true },
    { name: 'tv_csrf', value: 'synthetic', url: portal },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(`${portal}/app/settings?organization=org-a`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Organization settings', exact: true })).toBeVisible();
    const mobile = viewport.width < 768;
    if (mobile) await page.getByRole('button', { name: 'Open navigation menu', exact: true }).click();
    const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
    await expect(nav).toBeVisible();
    for (const surface of surfaces) {
      await expect(nav.getByRole('link', { name: surface.label, exact: true }))
        .toHaveCount(surface.roles.includes(role) ? 1 : 0);
    }
    await expect(nav.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible();
    // Let menu-triggered RSC prefetches finish before replacing the document.
    // WebKit reports aborted prefetches as page errors on rapid hard navigation.
    await page.waitForLoadState('networkidle');
    await page.screenshot({
      path: `role-switch-artifacts/${engine}-${role}-navigation.png`,
      fullPage: true, animations: 'disabled',
    });
    if (mobile) await page.keyboard.press('Escape');

    // Navigate directly even when sidebar hides the route. A rendered denial
    // is required, not merely an HTTP 200 from Next's page shell.
    for (const surface of surfaces) {
      await page.goto(`${portal}/app/${surface.route}?organization=org-a`, { waitUntil: 'networkidle' });
      await expect(page.getByRole('heading', {
        name: surface.heading ?? surface.label, exact: true, level: 1,
      })).toBeVisible();
      const allowed = surface.roles.includes(role);
      if (!allowed) {
        await expect(page.getByText(surface.denial, { exact: false })).toBeVisible();
        await expect(page.locator('main input, main select, main textarea')).toHaveCount(0);
      } else {
        await expect(page.getByText(/could not be loaded|Something went wrong/)).toHaveCount(0);
        if (surface.route === 'settings') {
          await control(page, 'button', 'Save changes', administrators.includes(role));
          if (!administrators.includes(role)) {
            await expect(page.getByText('does not include changing its settings.', { exact: false })).toBeVisible();
          }
        }
        if (surface.route === 'campaigns') {
          await control(page, 'button', 'Create campaign', managers.includes(role));
          if (role === 'VIEWER') {
            await expect(page.getByText('No campaign controls are available to this role.', { exact: false })).toBeVisible();
            await expect(page.getByRole('button', { name: /Edit campaign|Delete campaign|Start now/ })).toHaveCount(0);
          }
        }
        if (surface.route === 'contacts') {
          await control(page, 'button', 'Add Contact', managers.includes(role));
          await control(page, 'button', 'Import contacts', managers.includes(role));
        }
        if (surface.route === 'contact-groups') {
          await control(page, 'button', 'Create group', managers.includes(role));
        }
        if (surface.route === 'reports') {
          const emptyReports = page.getByRole('heading', { name: 'No calls yet', exact: true });
          // Organization totals and Call history each have an empty state.
          await expect(emptyReports).toHaveCount(2);
          for (const emptyReport of await emptyReports.all()) await expect(emptyReport).toBeVisible();
          await expect(page.getByText('You do not have reporting access', { exact: false })).toHaveCount(0);
        }
        if (surface.route === 'audio') {
          await expect(page.getByRole('heading', { name: 'Audio assets', exact: true })).toBeVisible();
          await control(page, 'button', 'Record audio', managers.includes(role));
          await control(page, 'button', 'Upload audio', managers.includes(role));
        }
        if (surface.route === 'team') {
          await control(page, 'link', 'Invite a member', administrators.includes(role));
          await control(page, 'button', 'Remove', administrators.includes(role));
          await control(page, 'button', 'Make owner', role === 'OWNER');
        }
        if (surface.route === 'roles') await control(page, 'link', 'Create custom role', true);
        if (surface.route === 'billing') await control(page, 'button', 'Request top-up', true);
      }
      await page.screenshot({ path: `role-switch-artifacts/${engine}-${role}-${surface.route}.png`, fullPage: true, animations: 'disabled' });
    }

    await page.goto(`${portal}/app/campaigns?organization=org-b`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Choose an authorized workspace', exact: true })).toBeVisible();
    await expect(page.getByText('Synthetic RBAC draft', { exact: true })).toHaveCount(0);
    const foreign = await context.request.get(`${portal}/api/organizations/org-b/campaigns`);
    assert.equal(foreign.status(), 403);
    await page.screenshot({ path: `role-switch-artifacts/${engine}-${role}-foreign.png`, fullPage: true, animations: 'disabled' });
    assert.deepEqual(errors, [], `${role} ${engine}: no uncaught browser errors`);
    process.stdout.write(`Rendered customer UI ${engine} ${role}: navigation, 11 direct routes, actions/read-only, foreign denial PASS\n`);
  } catch (error) {
    await page.screenshot({ path: `role-switch-artifacts/${engine}-${role}-FAILURE.png`, fullPage: true, animations: 'disabled' });
    throw error;
  } finally {
    await context.close();
  }
}

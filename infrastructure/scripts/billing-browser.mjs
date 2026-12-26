import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const before = process.argv.includes('--baseline');
const id = '11111111-1111-4111-8111-111111111111';
const tariffOrgId = '22222222-2222-4222-8222-222222222222';
const membership = {
  organizationId: id,
  organizationName: 'Acacia Cooperative',
  organizationSlug: 'acacia',
  role: 'BILLING',
  permissions: ['billing:read', 'wallet:read', 'billing:update', 'organization:read'],
};
const wallet = {
  currency: 'UGX',
  amountMinor: '56900',
  reservedMinor: '0',
  availableMinor: '56900',
};
const now = new Date();
const createdAt = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
const tariffEffectiveFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
const tariffEffectiveUntil = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
const entry = {
  ...wallet,
  id: 'ledger',
  createdAt,
  description: 'Opening credit',
  reference: 'test-credit',
  type: 'CREDIT',
  status: 'COMPLETED',
};
const payment = {
  ...membership,
  id: 'request',
  createdAt,
  currency: 'UGX',
  amountMinor: '5000',
  status: 'PENDING',
  createdById: 'user',
  paymentIntentId: 'mtn-intent',
  provider: 'MTN_MOMO',
  environment: 'SANDBOX',
  providerReference: 'mtn-reference',
};
const action = 'platform.billing.wallet_adjusted';
const org = {
  id,
  name: membership.organizationName,
  slug: 'acacia',
  status: 'ACTIVE',
  billingProfilePresent: true,
  walletBalances: [{ ...wallet, entryCount: 1 }],
  topUpRequests: [{ currency: 'UGX', totalRequestedMinor: '5000', requestCount: 1 }],
};
const profile = { name: 'Acacia Cooperative', email: 'finance@example.test', address: 'Kampala' };
const tariffRows = [
  {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Standard voice',
    status: 'DRAFT',
    provider: 'synthetic-provider',
    currency: 'UGX',
    ratePerSecondMinor: '10',
    customerChargeMinor: '1000',
    effectiveFrom: tariffEffectiveFrom,
    effectiveUntil: tariffEffectiveUntil,
  },
];
const tariffOrganization = {
  id: tariffOrgId,
  name: 'Kampala Enterprise',
  slug: 'kampala-enterprise',
  status: 'ACTIVE',
  billingProfilePresent: true,
  walletBalances: [],
  topUpRequests: [],
};
const writes = [];
const mtnWrites = [];
const api = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname
    .replace(`/platform/billing/organizations/${id}`, '')
    .replace(`/platform/billing/organizations/${tariffOrgId}`, '')
    .replace(`/admin/organizations/${id}`, '')
    .replace(`/admin/organizations/${tariffOrgId}`, '')
    .replace(`/organizations/${id}`, '')
    .replace('/platform/billing', '');
  const json = (data) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(data));
  };
  if (req.method !== 'GET') {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    if (path === '/payments/mtn/top-up') {
      mtnWrites.push({ route: `${req.method} ${url.pathname}`, body });
      return json({
        intentId: 'mtn-intent',
        organizationId: id,
        amountMinor: body.amountMinor,
        currency: 'UGX',
        status: 'PENDING',
        referenceId: 'mtn-reference',
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
      });
    }
    writes.push({ route: `${req.method} ${url.pathname}`, body });
    if (path === '/wallet/adjustments' && writes.length === 1) {
      res.statusCode = 503;
      return json({ error: { code: 'unavailable', message: 'Fixture unavailable' } });
    }
    return json({ id: 'new', status: 'PENDING', profile });
  }
  const fixtures = {
    '/me': {
      userId: 'user',
      email: 'operator@example.test',
       platformRole: 'PLATFORM_OWNER',
      termsAccepted: true,
      memberships: [membership],
    },
    '/billing': {
      profile,
      topUps: [payment],
      collectionAvailable: true,
      collectionMessage: null,
    },
    '/overview': {
      organizations: { total: 1 },
      topUpRequests: {
        total: 1,
        totals: [{ currency: 'UGX', requestCount: 1, totalRequestedMinor: '5000' }],
      },
      walletTotals: org.walletBalances,
      notAvailable: ['invoices'],
    },
    '/wallet': wallet,
    '/wallet/transactions': { entries: [entry], nextCursor: null },
    '/voice-usage': {
      events: [
        {
          id: 'usage-event',
          attemptId: 'attempt-1',
          sessionId: 'session-1',
          billedSeconds: 12,
          ratePerSecondMinor: '10',
          fixedChargeMinor: '1000',
          customerChargeMinor: '1120',
          currency: 'UGX',
          pricingVersion: 'tariff-v1',
          state: 'COMPLETED',
          occurredAt: createdAt,
          createdAt,
          reversed: false,
        },
      ],
      nextCursor: null,
    },
    '/voice-pricing': {
      status: 'PUBLISHED',
      tariff: {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Standard voice',
        currency: 'UGX',
        ratePerSecondMinor: '10',
        fixedChargeMinor: '1000',
        estimated60SecondMinor: '1600',
        effectiveFrom: tariffEffectiveFrom,
        effectiveUntil: tariffEffectiveUntil,
      },
    },
    '/organizations': { organizations: [org], nextCursor: null },
    '/tariffs': tariffRows,
    '': tariffOrganization,
    '/payments': { payments: [payment], nextCursor: null },
    '/reconciliation': {
      alerts: [],
      paymentAlerts: [
        {
          paymentIntentId: 'mtn-intent',
          organizationId: id,
          organizationName: membership.organizationName,
          organizationSlug: membership.organizationSlug,
          amountMinor: '5000',
          currency: 'UGX',
          status: 'RECONCILIATION_REQUIRED',
          provider: 'MTN_MOMO',
          environment: 'SANDBOX',
          providerReference: 'mtn-reference',
          updatedAt: createdAt,
        },
      ],
      notAvailable: ['provider_settlement_source'],
    },
    '/audit': {
      events: [
        {
          id: 'event',
          trail: 'identity',
          occurredAt: createdAt,
          actor: { email: 'operator@example.test', userId: 'user' },
          outcome: 'SUCCESS',
          action:
            url.searchParams.get('action') === action
              ? action
              : 'platform.email_provider.configured',
        },
      ],
      nextCursor: null,
    },
  };
  if (path === '/payments/intents/mtn-intent') return json({ intentId: 'mtn-intent', status: 'SUCCEEDED' });
  if (!fixtures[path]) res.statusCode = 404;
  json(fixtures[path] ?? {});
});
api.listen(0, '127.0.0.1');
await once(api, 'listening');
const browser = await chromium.launch();
const servers = [];
await mkdir('billing-browser-artifacts', { recursive: true });
try {
  for (const app of ['web', 'admin']) {
    const admin = app === 'admin';
    const port = admin ? 3372 : 3371;
    const origin = `http://127.0.0.1:${port}`;
    const child = spawn(
      process.execPath,
      [
        'node_modules/next/dist/bin/next',
        'start',
        `apps/${app}`,
        '-H',
        '127.0.0.1',
        '-p',
        String(port),
      ],
      { env: { ...process.env, TRUEVINE_API_URL: `http://127.0.0.1:${api.address().port}` } },
    );
    servers.push(child);
    child.stderr.pipe(process.stderr);
    await new Promise((resolve, reject) => {
      child.on('exit', () => reject(new Error(`${app} failed to start`)));
      child.stdout.on('data', (chunk) => {
        if (/ready/i.test(String(chunk))) resolve();
      });
    });
    const page = await browser.newPage({
      viewport: { width: 320, height: 844 },
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(10000);
    await page
      .context()
      .addCookies(
        ['tv_session', 'tv_csrf'].map((name) => ({ name, value: 'synthetic', url: origin })),
      );
    await page.goto(origin + (admin ? '/admin/billing' : `/app/billing?organization=${id}`));
    const button = (name) => page.getByRole('button', { name, exact: true });
    const section = (name) =>
      page
        .getByRole('navigation', { name: 'Billing sections' })
        .getByRole('link', { name, exact: true });
    await page
      .getByText(admin ? 'Top-up requests' : 'Opening credit', { exact: true })
      .first()
      .waitFor();
    if (!admin && !before) {
      await page.getByText('Published voice pricing', { exact: true }).waitFor();
      await page.getByText('UGX 1,600', { exact: true }).waitFor();
      await page.getByText('12s billed', { exact: true }).waitFor();
    }
    const capture = async (width, label) => {
      await page.evaluate(async () => {
        await globalThis.document.fonts.ready;
      });
      if (!before)
        assert.equal(
          await page.evaluate(
            () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
          ),
          true,
          `${app} ${label} overflow at ${width}`,
        );
      if ([320, 390, 1440].includes(width))
        await page.screenshot({
          fullPage: !['adjustment-form', 'confirmation', 'Edit', 'Request', 'tariff-modal'].includes(label),
          animations: 'disabled',
          path: `billing-browser-artifacts/${before ? 'before' : 'after'}-${app}-${label}-${width}.png`,
        });
    };
    for (const width of before
      ? [320, 390, 1440]
      : [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 960 });
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      if (!admin && !before) {
        const clear = await page.evaluate(() => {
          const { document } = globalThis;
          return (
            document.querySelector('.page-header').getBoundingClientRect().top >=
            document.querySelector('.app-topbar').getBoundingClientRect().bottom
          );
        });
        assert.ok(clear, `Customer heading under sticky bar at ${width}px`);
      }
      await capture(width, 'overview');
      if (before) continue;
      if (admin) {
        for (const [name, text] of [
          ['Wallets', 'Opening credit'],
          ['Payments', 'UGX 5,000'],
          ['Reconciliation', 'No reconciliation alerts.'],
          ['Audit', 'Wallet adjusted'],
        ]) {
          await section(name).click();
          if (name === 'Audit')
            await page.locator('tbody summary').getByText(text, { exact: true }).waitFor();
          else await page.getByText(text, { exact: true }).first().waitFor();
          if (name === 'Reconciliation') {
            await page.getByText('Payment intents requiring review', { exact: true }).waitFor();
            await page.getByText('Acacia Cooperative', { exact: true }).waitFor();
          }
          if (name === 'Payments') {
            await page.locator('td[data-label="Provider"]').filter({ hasText: 'MTN_MOMO · SANDBOX' }).waitFor();
            await page.getByText('mtn-reference', { exact: true }).waitFor();
          }
          assert.equal(await section(name).getAttribute('aria-current'), 'page');
          await capture(width, name);
          if (width >= 1280 && name !== 'Reconciliation')
            for (const height of await page
              .locator('tbody tr')
              .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height)))
              assert.ok(
                height >= 48 && height <= (name === 'Payments' ? 88 : 64),
                `${name} row ${height}`,
              );
          if (name === 'Wallets') {
            await button('Adjust wallet').click();
            await page.getByRole('radio', { name: /Debit/ }).check();
            await page.getByLabel('Amount (UGX)').fill('5000');
            await page.getByLabel('Reason', { exact: false }).fill('Correction');
            await page.getByText('Current ledger balance:', { exact: false }).waitFor();
            await capture(width, 'adjustment-form');
            await button('Review adjustment').click();
            await page.getByRole('alertdialog').waitFor();
            await capture(width, 'confirmation');
            await page.keyboard.press('Escape');
            await page.getByRole('dialog').waitFor({ state: 'hidden' });
          }
        }
        await page.goBack();
        await page.getByText('No reconciliation alerts.').waitFor();
        await section('Overview').click();
        await page.getByText('Top-up requests', { exact: true }).waitFor();
      } else {
        for (const name of ['Edit billing details', 'Request top-up']) {
          await button(name).click();
          const dialog = page.getByRole('dialog');
          await dialog.waitFor();
          if (name === 'Request top-up') {
            const field = dialog.getByLabel('Amount (UGX)');
            await field.fill('0');
            await button('Review request').click();
            assert.equal(await field.evaluate((input) => input.validity.valid), false);
            await field.fill('5000');
            await button('Review request').click();
            await button('Confirm request').waitFor();
          }
          await capture(width, name.split(' ')[0]);
          assert.ok(
            await dialog.evaluate(
              (el) =>
                el.contains(el.ownerDocument.activeElement) && el.scrollWidth <= el.clientWidth,
            ),
          );
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
          assert.ok(await button(name).evaluate((el) => el === el.ownerDocument.activeElement));
        }
     }
     process.stdout.write(`${app} ${width}px passed\n`);
    }
    if (!before && admin) {
      await page.goto(origin + `/admin/organizations/${tariffOrgId}/tariffs`);
      await page.getByText('Kampala Enterprise', { exact: true }).waitFor();
      for (const width of [320, 390, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: width < 500 ? 844 : 960 });
        await page.evaluate(() => globalThis.scrollTo(0, 0));
        assert.equal(
          await page.evaluate(
            () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
          ),
          true,
          `admin tariffs overflow at ${width}`,
        );
        await page.locator('td[data-label="Rate / sec"]').waitFor();
        await capture(width, 'tariffs');
        await page.getByRole('button', { name: 'Create draft tariff', exact: true }).click();
        const tariffForm = page.locator('form').filter({ hasText: 'Create draft tariff' });
        await tariffForm.waitFor();
        await page.getByText('Provider cost is the per-second rate paid to the voice provider.', { exact: false }).waitFor();
        await capture(width, 'tariff-modal');
        await page.locator('main.min-h-screen').getByRole('button', { name: 'Close', exact: true }).click();
        await tariffForm.waitFor({ state: 'hidden' });
      }
    }
    assert.deepEqual(writes, [], 'No writes on review or cancellation');
    if (!before && admin) {
      await page.goto(origin + '/admin/billing');
      await page.getByText('Top-up requests', { exact: true }).waitFor();
      await section('Wallets').click();
      await button('Adjust wallet').click();
      await page.getByRole('radio', { name: /Debit/ }).check();
      await page.getByLabel('Amount (UGX)').fill('5000');
      await page.getByLabel('Reason', { exact: false }).fill('Fixture correction');
      await button('Review adjustment').click();
      await button('Confirm adjustment').click();
      await page.getByText('Fixture unavailable').waitFor();
      await button('Confirm adjustment').click();
      await page.getByText(`Adjustment recorded for ${org.name}.`).waitFor();
      assert.equal(writes.length, 2);
      assert.equal(
        writes[0].route,
        `POST /platform/billing/organizations/${id}/wallet/adjustments`,
      );
      assert.equal(writes[0].body.amountMinor, '-5000');
      assert.ok(writes[0].body.idempotencyKey);
      assert.deepEqual(writes[0], writes[1], 'Retry must reuse the original adjustment key');
    } else if (!before) {
      await button('Edit billing details').click();
      await button('Save billing details').click();
      await page.getByText('Billing details saved.').waitFor();
      await button('Request top-up').click();
      const topUpDialog = page.getByRole('dialog');
      await topUpDialog.getByLabel('Amount (UGX)').fill('5000');
      await button('Review request').click();
      await button('Confirm request').click();
      await page.getByText(/Request pending\. No payment/).waitFor();
      assert.equal(await page.locator('.billing-balance').innerText(), 'UGX 56,900');
      assert.deepEqual(
        writes.map((write) => write.route),
        [`PATCH /organizations/${id}/billing`, `POST /organizations/${id}/wallet/top-ups`],
      );
      assert.equal(writes[1].body.amountMinor, '5000');
      const mtnAmount = page.locator('#mtn-top-up-amount');
      const mtnPhone = page.locator('#mtn-top-up-phone');
      await mtnAmount.fill('0');
      assert.equal(await mtnAmount.evaluate((input) => input.validity.valid), false);
      await mtnAmount.fill('5000');
      await mtnPhone.fill('123');
      assert.equal(await mtnPhone.evaluate((input) => input.validity.valid), false);
      await mtnPhone.fill('+256700000000');
      await button('Pay with MTN Mobile Money').click();
      await page.getByText(/Payment intent mtn-intent is PENDING\./).waitFor();
      await capture(390, 'mtn-pending');
      await button('Refresh payment status').click();
      await page.getByText(/Payment intent mtn-intent is SUCCEEDED\./).waitFor();
      await capture(390, 'mtn-success');
      assert.equal(mtnWrites.length, 1);
      assert.equal(mtnWrites[0].route, `POST /organizations/${id}/payments/mtn/top-up`);
      assert.equal(mtnWrites[0].body.amountMinor, '5000');
      assert.equal(mtnWrites[0].body.currency, 'UGX');
      assert.match(mtnWrites[0].body.idempotencyKey, /^[0-9a-f-]{36}$/);
      assert.equal(mtnWrites[0].body.phoneNumber, '+256700000000');
    }
    writes.length = 0;
    await page.close();
  }
} finally {
  for (const child of servers) child.kill();
  api.close();
  await browser.close();
}

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const localChrome =
  process.env.PLAYWRIGHT_EXECUTABLE_PATH ??
  [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].find((candidate) => existsSync(candidate));

const portal = 'http://127.0.0.1:3000';
const organizationId = 'campaign-demo';
const campaignPath = `/organizations/${organizationId}/campaigns`;
const campaignId = 'campaign-1';
const createdAt = '2026-12-01T08:00:00.000Z';
const updatedAt = '2026-12-02T08:00:00.000Z';
const artifactDirectory = 'campaign-browser-artifacts';
const widths = [320, 390, 768, 1024, 1440, 1920];

const groups = [{ id: 'members', name: 'Pilot members', memberCount: 24 }];
const assets = [
  {
    id: 'welcome',
    name: 'Welcome message',
    source: 'RECORDING',
    mimeType: 'audio/wav',
    durationMs: 9000,
    byteSize: '144044',
    campaignCount: 1,
    createdAt,
  },
];
const draft = {
  id: campaignId,
  name: 'December member update',
  status: 'DRAFT',
  audioAssetId: 'welcome',
  scheduledAt: null,
  retryMaxAttempts: 2,
  retryDelayMinutes: 30,
  audienceGroupIds: ['members'],
  createdAt,
  updatedAt,
};
const campaignRows = [draft];

const statusCounts = {
  ANSWERED: 1,
  BUSY: 0,
  CANCELLED: 0,
  COMPLETED: 1,
  DIALING: 0,
  FAILED: 0,
  NO_ANSWER: 0,
  QUEUED: 0,
  RINGING: 0,
  TIMEOUT: 0,
};
const analyticsCampaign = {
  campaignId,
  name: draft.name,
  status: 'DRAFT',
  createdAt,
  attempts: 2,
  answered: 2,
  statusCounts,
  spend: { amountMinor: '5000', currency: 'UGX' },
  estimatedSpend: { amountMinor: '5000', currency: 'UGX' },
};
const analyticsFilters = { from: null, to: null, campaignIds: [] };
const analyticsReconciliation = { status: 'RECONCILED', usageEvents: 2, ledgerEntries: 2 };
const analyticsDetail = {
  organizationId,
  campaign: analyticsCampaign,
  filters: analyticsFilters,
  reconciliation: analyticsReconciliation,
};
const analyticsCalls = {
  organizationId,
  totals: analyticsCampaign,
  filters: analyticsFilters,
  reconciliation: analyticsReconciliation,
  page: 1,
  pageSize: 20,
  total: 2,
  totalPages: 1,
  campaign: {
    campaignId,
    name: draft.name,
    status: 'DRAFT',
    createdAt,
  },
  items: [
    {
      campaignId,
      attemptId: 'attempt-1',
      state: 'ANSWERED',
      answered: true,
      spend: { amountMinor: '2500', currency: 'UGX' },
      usage: {
        billedSeconds: 30,
        ratePerSecondMinor: '50',
        fixedChargeMinor: '1000',
        pricingVersion: 'synthetic-v1',
      },
    },
    {
      campaignId,
      attemptId: 'attempt-2',
      state: 'COMPLETED',
      answered: true,
      spend: { amountMinor: '2500', currency: 'UGX' },
      usage: {
        billedSeconds: 30,
        ratePerSecondMinor: '50',
        fixedChargeMinor: '1000',
        pricingVersion: 'synthetic-v1',
      },
    },
  ],
};

const memberships = [
  {
    organizationId,
    organizationSlug: organizationId,
    organizationName: 'Synthetic Campaign Workspace',
    role: 'OWNER',
    permissions: [
      'campaign:read',
      'campaign:create',
      'campaign:update',
      'campaign:delete',
      'campaign:launch',
      'reporting:read',
    ],
  },
];

let preflightCount = 0;
let activationRequests = 0;
let callPlacementRequests = 0;
let chargeRequests = 0;
const requestLog = [];

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

function preflightResponse() {
  preflightCount += 1;
  if (preflightCount === 1) {
    return {
      valid: false,
      eligibleContactCount: 24,
      activation: { status: 'unavailable' },
      pricing: { status: 'unavailable' },
      issues: [
        {
          code: 'pricing_unavailable',
          message:
            'A cost estimate is unavailable right now. Try again later or contact your organization owner.',
        },
      ],
    };
  }
  return {
    valid: true,
    eligibleContactCount: 24,
    activation: { status: 'ready' },
    pricing: {
      status: 'estimated',
      version: 'synthetic-v1',
      expiresAt: '2027-01-01T00:00:00.000Z',
      currency: 'UGX',
      charges: [{ label: 'Voice message', amountMinor: '5000' }],
      totalMinor: '5000',
      shortfallMinor: '0',
      spendingCapMinor: '100000',
      exceedsSpendingCap: false,
    },
    issues: [],
  };
}

const api = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const pathname = url.pathname;
  requestLog.push(`${request.method ?? 'GET'} ${pathname}`);

  if (!request.headers.cookie?.includes('tv_session=synthetic-campaign')) {
    json(response, 401, { error: { code: 'unauthenticated' } });
    return;
  }
  if (pathname === '/me') {
    json(response, 200, {
      userId: 'synthetic-owner',
      email: 'campaign-owner@example.test',
      platformRole: null,
      termsVersion: 'test',
      termsAccepted: true,
      memberships,
    });
    return;
  }
  if (pathname === campaignPath && request.method === 'GET') {
    json(response, 200, campaignRows);
    return;
  }
  if (pathname === `${campaignPath}/${campaignId}` && request.method === 'GET') {
    json(response, 200, draft);
    return;
  }
  if (pathname === `${campaignPath}/${campaignId}/preflight` && request.method === 'POST') {
    json(response, 200, preflightResponse());
    return;
  }
  if (pathname === `${campaignPath}/${campaignId}/activate` && request.method === 'POST') {
    activationRequests += 1;
    json(response, 409, {
      error: {
        code: 'campaign_not_ready',
        message: 'Campaign is not ready.',
      },
    });
    return;
  }
  if (pathname.includes('/voice-provider') || pathname.includes('/charges')) {
    chargeRequests += 1;
    json(response, 404, { error: { code: 'not_found' } });
    return;
  }
  if (pathname.includes('/calls/place') || pathname.includes('/voice/calls')) {
    callPlacementRequests += 1;
    json(response, 404, { error: { code: 'not_found' } });
    return;
  }
  if (pathname === `/organizations/${organizationId}/contact-groups`) {
    json(response, 200, groups);
    return;
  }
  if (pathname === `/organizations/${organizationId}/audio-assets`) {
    json(response, 200, assets);
    return;
  }
  if (pathname === `/organizations/${organizationId}/analytics/campaigns/${campaignId}`) {
    // Keep the first detail load visible long enough to capture the loading state.
    if (requestLog.filter((entry) => entry === `GET ${pathname}`).length === 1) {
      await delay(450);
    }
    json(response, 200, analyticsDetail);
    return;
  }
  if (pathname === `/organizations/${organizationId}/analytics/campaigns/${campaignId}/calls`) {
    json(response, 200, analyticsCalls);
    return;
  }
  if (pathname === `/organizations/${organizationId}/analytics/summary`) {
    json(response, 200, {
      organizationId,
      totals: analyticsCampaign,
      filters: analyticsFilters,
      reconciliation: analyticsReconciliation,
    });
    return;
  }
  if (pathname === `/organizations/${organizationId}/analytics/campaigns`) {
    json(response, 200, {
      organizationId,
      campaigns: [analyticsCampaign],
      filters: analyticsFilters,
      reconciliation: analyticsReconciliation,
      totals: analyticsCampaign,
    });
    return;
  }
  json(response, 403, { error: { code: 'permission_denied' } });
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

async function openCampaigns(browser, viewport = { width: 1440, height: 1024 }) {
  const context = await browser.newContext({ viewport });
  await context.addCookies([
    { name: 'tv_session', value: 'synthetic-campaign', url: portal, httpOnly: true },
    { name: 'tv_csrf', value: 'synthetic-campaign', url: portal },
  ]);
  const page = await context.newPage();
  await page.goto(`${portal}/app/campaigns?organization=${organizationId}`, {
    waitUntil: 'networkidle',
  });
  await page.getByRole('heading', { name: 'Campaigns', level: 1 }).waitFor();
  return page;
}

async function assertLayout(page, width, label) {
  const layout = await page.evaluate(() => {
    const documentElement = globalThis.document.documentElement;
    const heading = globalThis.document.querySelector('main h1')?.getBoundingClientRect();
    const topbar = globalThis.document.querySelector('.app-topbar')?.getBoundingClientRect();
    const unnamedControls = [
      ...globalThis.document.querySelectorAll('button, input, select, textarea'),
    ]
      .filter((control) => control.getAttribute('type') !== 'hidden')
      .filter((control) => {
        const explicit = control.getAttribute('aria-label') || control.getAttribute('title');
        const label =
          control.id &&
          [...globalThis.document.querySelectorAll('label')].some(
            (candidate) => candidate.htmlFor === control.id,
          );
        const surroundingLabel = control.closest('label');
        return !(explicit || label || surroundingLabel || control.textContent?.trim());
      })
      .map((control) => control.outerHTML.slice(0, 120));
    const overflowingElements = [...globalThis.document.querySelectorAll('*')]
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(({ rect }) => rect.right > globalThis.innerWidth + 1 || rect.left < -1)
      .sort((a, b) => b.rect.right - a.rect.right)
      .slice(0, 5)
      .map(({ element, rect }) => ({
        tag: element.tagName,
        className: element.className,
        left: rect.left,
        right: rect.right,
        width: rect.width,
      }));
    return {
      overflow: documentElement.scrollWidth - globalThis.innerWidth,
      headingTop: heading?.top ?? -1,
      topbarBottom: topbar?.bottom ?? 0,
      headingCount: globalThis.document.querySelectorAll('main h1').length,
      unnamedControls,
      overflowingElements,
    };
  });
  assert.ok(layout.overflow <= 1, `${label} overflows at ${width}px: ${JSON.stringify(layout)}`);
  assert.ok(
    layout.headingTop >= layout.topbarBottom,
    `${label} heading is obscured at ${width}px: ${JSON.stringify(layout)}`,
  );
  assert.equal(layout.headingCount, 1, `${label} has one primary heading`);
  assert.deepEqual(layout.unnamedControls, [], `${label} has no unnamed form controls`);
}

async function captureWidths(page, name) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1024 });
    await page.evaluate(() => globalThis.scrollTo(0, 0));
    await page.waitForTimeout(400);
    await assertLayout(page, width, name);
    await page.screenshot({
      path: `${artifactDirectory}/${name}-${width}.png`,
      fullPage: true,
    });
  }
}

async function runLighthouse() {
  if (process.env.RUN_LIGHTHOUSE !== '1') return null;
  const windows = process.platform === 'win32';
  const command = windows ? (process.env.ComSpec ?? 'cmd.exe') : 'npx';
  const lighthouseOutput = resolve(artifactDirectory, 'lighthouse.json');
  const lighthouseHeaders = resolve(artifactDirectory, 'lighthouse-headers.json');
  await writeFile(
    lighthouseHeaders,
    JSON.stringify({ Cookie: 'tv_session=synthetic-campaign; tv_csrf=synthetic-campaign' }),
  );
  const args = [
    '--yes',
    'lighthouse@13.9.1',
    `${portal}/app/campaigns?organization=${organizationId}`,
    '--preset=desktop',
    '--only-categories=accessibility,performance',
    '--output=json',
    `--output-path=${lighthouseOutput}`,
    `--extra-headers=${lighthouseHeaders}`,
    '--quiet',
  ];
  const lighthouse = spawn(command, windows ? ['/d', '/s', '/c', 'npx', ...args] : args, {
    env: { ...process.env, ...(localChrome ? { CHROME_PATH: resolve(localChrome) } : {}) },
    stdio: 'inherit',
  });
  const [code] = await once(lighthouse, 'exit');
  assert.equal(code, 0, 'Lighthouse audit completed successfully');
  const report = JSON.parse(await readFile(lighthouseOutput, 'utf8'));
  const accessibility = report.categories?.accessibility?.score;
  const performance = report.categories?.performance?.score;
  assert.equal(typeof accessibility, 'number', 'Lighthouse returned an accessibility score');
  assert.equal(typeof performance, 'number', 'Lighthouse returned a performance score');
  assert.ok(accessibility >= 0.9, `Accessibility score is below 0.90: ${accessibility}`);
  process.stdout.write(
    `Lighthouse accessibility=${accessibility.toFixed(2)} performance=${performance.toFixed(2)}\n`,
  );
  return { accessibility, performance };
}

try {
  for (let attempt = 0; ; attempt += 1) {
    const ready = await fetch(portal).then(
      (result) => result.ok,
      () => false,
    );
    if (ready) break;
    if (attempt === 39 || web.exitCode !== null) {
      throw new Error('Disposable campaign portal did not start.');
    }
    await delay(500);
  }

  await mkdir(artifactDirectory, { recursive: true });
  const lighthouseScores = await runLighthouse();
  const browser = await chromium.launch(
    localChrome ? { executablePath: resolve(localChrome) } : {},
  );
  try {
    const page = await openCampaigns(browser);
    await captureWidths(page, 'campaign-dashboard');

    await page.setViewportSize({ width: 1440, height: 1024 });
    await page.getByRole('button', { name: 'Create campaign' }).click();
    await page.getByRole('heading', { name: 'Create campaign' }).waitFor();
    await captureWidths(page, 'campaign-builder');
    // Review each step at every supported viewport.
    await page.setViewportSize({ width: 1440, height: 1024 });
    await page.getByLabel('Campaign name').fill(draft.name);
    for (let step = 0; step < 5; step++) {
      await page.getByText(`Step ${step + 1} of 5`, { exact: false }).waitFor();
      await captureWidths(page, `campaign-builder-step-${step}`);
      if (step === 0) {
        const field = await page.getByLabel('Campaign name').evaluate((input) => {
          const rect = input.getBoundingClientRect();
          const label = input.labels[0].getBoundingClientRect();
          return { height: rect.height, top: rect.top, labelBottom: label.bottom };
        });
        assert.ok(field.height >= 44, 'Campaign name has a usable input target');
        assert.ok(field.top >= field.labelBottom, 'Campaign label and input do not overlap');
      }
      if (step < 4) {
        await page.getByRole('button', { name: 'Continue' }).click();
        await page.waitForTimeout(200);
      }
    }
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.setViewportSize({ width: 1440, height: 1024 });
    await page.getByRole('button', { name: `Review campaign ${draft.name}` }).click();
    await page.getByRole('heading', { name: draft.name }).waitFor();

    await page.getByRole('button', { name: 'Analytics' }).click();
    await page.getByText('Loading campaign analytics…', { exact: true }).waitFor();
    await page.screenshot({
      path: `${artifactDirectory}/campaign-detail-loading-1440.png`,
      fullPage: true,
    });
    await page.getByRole('heading', { name: 'Performance and spend' }).waitFor();
    await assertLayout(page, 1440, 'campaign-detail-analytics');
    await page.screenshot({
      path: `${artifactDirectory}/campaign-detail-analytics-1440.png`,
      fullPage: true,
    });
    await page.getByRole('heading', { name: 'Call history', level: 4 }).waitFor();
    await page.getByText('No calls yet', { exact: false }).count();
    await captureWidths(page, 'campaign-detail');
    await page.setViewportSize({ width: 1440, height: 1024 });
    await page.getByRole('button', { name: 'Call History' }).click();
    await page.getByRole('heading', { name: 'Call History', level: 3 }).waitFor();
    await captureWidths(page, 'campaign-detail-call-history');

    await page.setViewportSize({ width: 1440, height: 1024 });
    await page.getByRole('button', { name: 'Readiness' }).click();
    await page.getByRole('button', { name: 'Check readiness' }).click();
    await page.getByText('Resolve these items before launch', { exact: true }).waitFor();
    await page.screenshot({
      path: `${artifactDirectory}/campaign-readiness-rejected-1440.png`,
      fullPage: true,
    });

    await page.getByRole('button', { name: 'Check readiness' }).click();
    await page.getByText('Ready to launch', { exact: true }).waitFor();
    await page.getByText('Estimated cost', { exact: true }).waitFor();
    await page.screenshot({
      path: `${artifactDirectory}/campaign-readiness-ready-1440.png`,
      fullPage: true,
    });

    await page.getByRole('button', { name: 'Start now' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Confirm campaign start' }).waitFor();
    const focusedBefore = await page.evaluate(() =>
      globalThis.document.activeElement?.textContent?.trim(),
    );
    assert.equal(focusedBefore, 'Confirm launch', 'Launch dialog focuses its primary action');
    await page.screenshot({
      path: `${artifactDirectory}/campaign-launch-modal-1440.png`,
      fullPage: false,
    });
    await page.getByRole('button', { name: 'Confirm launch' }).click();
    await dialog.getByRole('alert').getByText('Campaign is not ready.', { exact: true }).waitFor();
    await page.screenshot({
      path: `${artifactDirectory}/campaign-launch-rejected-1440.png`,
      fullPage: false,
    });
    assert.equal(activationRequests, 1);
    assert.equal(callPlacementRequests, 0);
    assert.equal(chargeRequests, 0);
    assert.ok(
      requestLog.every(
        (entry) =>
          !entry.includes('/calls/place') &&
          !entry.includes('/voice/calls') &&
          !entry.includes('/charges'),
      ),
      'Synthetic campaign flow made no provider or billing request',
    );

    const manifest = {
      generatedAt: new Date().toISOString(),
      synthetic: true,
      portal,
      widths,
      screenshots: [
        'campaign-dashboard-{width}.png',
        'campaign-builder-{width}.png',
        'campaign-detail-{width}.png',
        'campaign-builder-step-0-{width}.png',
        'campaign-builder-step-1-{width}.png',
        'campaign-builder-step-2-{width}.png',
        'campaign-builder-step-3-{width}.png',
        'campaign-builder-step-4-{width}.png',
        'campaign-detail-loading-1440.png',
        'campaign-detail-analytics-1440.png',
        'campaign-detail-call-history-{width}.png',
        'campaign-readiness-rejected-1440.png',
        'campaign-readiness-ready-1440.png',
        'campaign-launch-modal-1440.png',
        'campaign-launch-rejected-1440.png',
      ],
      assertions: {
        preflightRejections: preflightCount >= 1,
        validReadiness: preflightCount >= 2,
        confirmationFocus: focusedBefore === 'Confirm launch',
        backendRejectionDisplayed: true,
        activationRequests,
        callPlacementRequests,
        chargeRequests,
      },
      ...(lighthouseScores ? { lighthouse: lighthouseScores } : {}),
    };
    await writeFile(`${artifactDirectory}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
    process.stdout.write(
      `Synthetic campaign browser flow verified at ${widths.length} widths; screenshots in ${artifactDirectory}\n`,
    );
  } finally {
    await browser.close();
  }
} finally {
  web.kill();
  api.closeAllConnections();
  api.close();
}

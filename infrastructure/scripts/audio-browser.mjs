import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const { chromium, webkit } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const portal = 'http://127.0.0.1:3000';
const audioPath = '/organizations/audio-demo/audio-assets';
const contentPath = `${audioPath}/sample/content`;
const createdAt = '2026-11-30T01:52:45.618Z';
const longName = `Welcome ${'international-customer-announcement-'.repeat(3)}`;
const assets = [
  {
    id: 'sample',
    name: longName,
    source: 'RECORDING',
    mimeType: 'audio/wav',
    durationMs: 9000,
    byteSize: '144044',
    campaignCount: 1,
    createdAt,
  },
  {
    id: 'second',
    name: `Recording ${createdAt}`,
    source: 'RECORDING',
    mimeType: 'audio/webm',
    durationMs: 9000,
    byteSize: '1000',
    campaignCount: 0,
    createdAt,
  },
];
const wav = Buffer.alloc(44 + 9 * 8000 * 2);
wav.write('RIFF');
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(wav.length - 44, 40);

let mediaRequests = 0;
let uploadRequests = 0;
const campaigns = [];
const campaignPath = '/organizations/audio-demo/campaigns';
const memberships = [
  {
    organizationId: 'audio-demo',
    organizationSlug: 'audio-demo',
    organizationName: 'Demo Workspace',
    role: 'OWNER',
    permissions: [
      'audio:read',
      'audio:create',
      'campaign:read',
      'campaign:create',
      'campaign:update',
    ],
  },
];
const api = createServer((request, response) => {
  const json = (status, value) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(value));
  };
  if (!request.headers.cookie?.includes('tv_session=synthetic'))
    return json(401, { error: { code: 'unauthenticated' } });
  if (request.url === '/me')
    return json(200, {
      userId: 'demo',
      email: 'operator@example.test',
      platformRole: null,
      termsVersion: 'test',
      termsAccepted: true,
      memberships,
    });
  if (request.url === audioPath) return json(200, assets);
  if (request.url === `${audioPath}/quota`)
    return json(200, {
      currentTotalBytes: assets.reduce((total, asset) => total + Number(asset.byteSize), 0),
      currentFileCount: assets.length,
      maxTotalBytes: 50 * 1024 * 1024,
      maxSingleFileBytes: 10 * 1024 * 1024,
      maxFiles: 100,
    });
  if (request.url === '/organizations/audio-demo/contact-groups')
    return json(200, [{ id: 'members', name: 'Pilot members', memberCount: 3 }]);
  if (request.url === campaignPath && request.method === 'GET') return json(200, campaigns);
  if (request.url === campaignPath && request.method === 'POST') {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      const campaign = {
        ...JSON.parse(body),
        id: 'draft-1',
        status: 'DRAFT',
        createdAt,
        updatedAt: createdAt,
      };
      campaigns.push(campaign);
      json(201, campaign);
    });
    return;
  }
  if (request.url === `${campaignPath}/draft-1/preflight` && request.method === 'POST')
    return json(200, {
      valid: false,
      eligibleContactCount: 2,
      issues: [{ code: 'schedule_required', message: 'Choose a schedule before execution.' }],
      pricing: { status: 'unavailable' },
    });
  if (request.url === `${audioPath}/voices`)
    return json(200, { available: false, storageAvailable: true, voices: [] });
  if (request.url === `${audioPath}/recordings` && request.method === 'POST') {
    uploadRequests++;
    request.resume();
    request.on('end', () => json(201, { id: 'synthetic-upload' }));
    return;
  }
  if (request.url === contentPath) {
    mediaRequests++;
    const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), wav.length - 1) : wav.length - 1;
    const body = wav.subarray(start, end + 1);
    const headers = {
      'content-type': 'audio/wav',
      'accept-ranges': 'bytes',
      'content-length': body.length,
    };
    if (match) headers['content-range'] = `bytes ${start}-${end}/${wav.length}`;
    response.writeHead(match ? 206 : 200, headers);
    response.end(body);
    return;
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

async function openPage(browser, options, route) {
  const context = await browser.newContext(options);
  await context.addCookies([
    { name: 'tv_session', value: 'synthetic', url: portal, httpOnly: true },
    { name: 'tv_csrf', value: 'synthetic', url: portal },
  ]);
  const page = await context.newPage();
  await page.goto(`${portal}/app/${route}?organization=audio-demo`);
  return page;
}

async function openLibrary(browser, options) {
  const page = await openPage(browser, options, 'audio');
  await page.getByRole('heading', { name: 'Audio assets' }).waitFor();
  return page;
}

async function verifyFreshHeading(page, width) {
  await page.getByRole('heading', { name: 'Audio assets' }).waitFor();
  const layout = await page.evaluate(async () => {
    const { document, scrollY } = globalThis;
    await document.fonts.ready;
    const heading = document.querySelector('main h1');
    const bar = document.querySelector('.app-topbar');
    const title = heading.getBoundingClientRect();
    const topbar = bar.getBoundingClientRect();
    return {
      scrollY: globalThis.scrollY,
      initialScrollY: scrollY,
      headingTop: title.top,
      headingBottom: title.bottom,
      barBottom: topbar.bottom,
      visible: heading.contains(document.elementFromPoint(title.left + 2, title.top + 2)),
    };
  });
  assert.equal(layout.initialScrollY, 0, `Fresh load starts at the top at ${width}px`);
  assert.equal(layout.scrollY, 0, `Page remains at the top at ${width}px`);
  assert.ok(
    layout.headingTop >= layout.barBottom && layout.visible,
    `Heading is obscured at ${width}px: ${JSON.stringify(layout)}`,
  );
  assert.ok(layout.headingBottom > layout.headingTop);
  process.stdout.write(`Fresh-load heading visible at ${width}px\n`);
}

try {
  for (let attempt = 0; ; attempt++) {
    const ready = await fetch(portal).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) break;
    if (attempt === 39 || web.exitCode !== null)
      throw new Error('Disposable customer portal did not start.');
    await delay(500);
  }
  await mkdir('audio-browser-artifacts', { recursive: true });
  const desktop = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  try {
    const securityPage = await openPage(desktop, {}, 'audio');
    const securityContext = securityPage.context();
    try {
      const foreign = await securityContext.request.get(
        portal + '/api/organizations/foreign-qa/audio-assets',
      );
      assert.equal(foreign.status(), 403);
      assert.ok(!(await foreign.text()).includes(longName));
      const platform = await securityContext.request.get(
        portal + '/api/platform/operations/metrics',
      );
      assert.equal(platform.status(), 404);
      await securityContext.clearCookies();
      const anonymous = await securityContext.request.get(portal + '/api' + audioPath);
      assert.equal(anonymous.status(), 401);
      assert.ok(!(await anonymous.text()).includes(longName));
      await securityPage.goto(portal + '/app/audio?organization=audio-demo');
      await securityPage.waitForURL(/\/sign-in(?:[?#]|$)/);
      process.stdout.write(
        'Browser customer session, foreign tenant and platform proxy denials verified\n',
      );
    } finally {
      await securityContext.close();
    }

    const page = await openLibrary(desktop, {
      viewport: { width: 1440, height: 1000 },
      permissions: ['microphone'],
    });
    const recent = page.getByRole('listitem').filter({ hasText: longName });
    await recent.getByTestId('audio-duration').waitFor();
    const durationText = await recent.getByTestId('audio-duration').textContent();
    assert.equal(durationText?.trim(), '0:00 / 0:09', 'Duration display should show 0:00 / 0:09');
    assert.equal(mediaRequests, 0, 'Saved audio stays unloaded until requested');
    assert.equal(
      await recent.locator('audio:not([aria-hidden="true"])').count(),
      0,
      'Saved audio has no visible duplicate native player',
    );
    assert.equal(await recent.locator('details').count(), 0, 'Saved audio exposes one playback surface');
    assert.equal(
      await recent.getByRole('button', { name: `Play ${longName}` }).count(),
      1,
      'Saved audio keeps one accessible custom play control',
    );
    await page.getByRole('heading', { name: 'Generate speech' }).waitFor();
    await page
      .getByText('Text-to-speech is currently unavailable', { exact: false })
      .first()
      .waitFor();
    assert.equal(await page.getByText('AUDIO_TTS_REGION', { exact: false }).count(), 0);

    for (const width of [320, 360, 375, 390, 414, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.reload();
      await verifyFreshHeading(page, width);
      await page.evaluate(async () => {
        await globalThis.document.fonts.ready;
      });
      const overflow = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
      );
      assert.ok(overflow <= 1, `Audio Library overflows at ${width}px by ${overflow}px`);
      if (width >= 375) {
        const playButton = recent.getByRole('button', { name: `Play ${longName}` });
        // The heading is server-rendered; wait for the hydrated player control
        // before measuring it after a responsive reload.
        await playButton.waitFor();
        const bounds = await playButton.boundingBox();
        assert.ok(
          bounds && bounds.height >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= width,
        );
      }
      process.stdout.write(`Layout verified at ${width}px\n`);
      if (width === 1440 || width === 390)
        await page.screenshot({
          path: `audio-browser-artifacts/audio-after-${width}.png`,
          fullPage: true,
        });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const play = recent.getByRole('button', { name: `Play ${longName}` });
    await play.focus();
    await page.keyboard.press('Enter');
    const pause = recent.getByRole('button', { name: `Pause ${longName}` });
    await pause.waitFor();
    const seek = recent.getByRole('slider', { name: `Seek in ${longName}` });
    await page.waitForFunction(() =>
      globalThis.document.querySelector('input[type=range]:enabled'),
    );
    await seek.focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    assert.ok(Number(await seek.inputValue()) > 0, 'Seeking advances the audio clock');
    await pause.click();
    await play.waitFor();
    await recent.getByRole('button', { name: 'Replay' }).click();
    await pause.waitFor();
    await pause.click();

    // Open Record modal and start recording
    await page.getByRole('button', { name: 'Record audio' }).click();
    await page.getByRole('button', { name: 'Start recording' }).click();
    const recording = page.getByText('Recording', { exact: true });
    const recorderError = page.locator('.notice-error[role="alert"]');
    await recording.or(recorderError).waitFor();
    assert.ok(await recording.isVisible(), (await recorderError.allTextContents()).join('\n'));
    await page
      .getByLabel('Elapsed recording time')
      .filter({ hasText: /^0:0[1-9]$/ })
      .waitFor();
    for (const width of [320, 375, 390, 480, 768, 900, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: width < 500 ? 700 : 900 });
      const fits = await page.getByLabel('Elapsed recording time').evaluate((timer) => {
        const modal = timer.closest('[role="dialog"]');
        const range = timer.ownerDocument.createRange();
        range.selectNodeContents(timer);
        return (
          range.getClientRects().length === 1 &&
          modal.scrollWidth <= modal.clientWidth &&
          [...modal.querySelectorAll('button')].every((button) => {
            const rect = button.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= timer.ownerDocument.documentElement.clientWidth;
          })
        );
      });
      assert.ok(fits, `Recording timer or controls overflow at ${width}px`);
       if ([320, 390, 768, 1024, 1440, 1920].includes(width)) {
         await page.screenshot({ path: `audio-browser-artifacts/recorder-${width}.png` });
       }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Stop recording' }).click();
    const recordingPreview = page.getByRole('button', { name: 'Play Recording', exact: true });
    await recordingPreview.waitFor();
    assert.equal(
      await page.locator('audio:not([aria-hidden="true"])').count(),
      0,
      'Recording has no visible duplicate native player',
    );
    assert.equal(await page.locator('[data-recording-state="captured"]').count(), 1);
    assert.equal(uploadRequests, 0);
    await page.getByRole('button', { name: 'Discard recording' }).click();
    await page.getByText('You have an unsaved recording. Discard it?', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Play Recording', exact: true }).count(), 0);
    assert.equal(uploadRequests, 0);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();

    // Open Upload modal and test file validation
    await page.getByRole('button', { name: 'Upload audio' }).click();
    const fileInput = page.getByLabel('Audio file', { exact: true });
    await fileInput.setInputFiles({
      name: 'invalid.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('invalid'),
    });
    await page.getByText('Choose a supported audio format', { exact: false }).waitFor();
    await fileInput.setInputFiles({ name: 'preview.wav', mimeType: 'audio/wav', buffer: wav });
    await page.getByText('preview.wav', { exact: true }).waitFor();
    assert.equal(uploadRequests, 0);
    await page.getByRole('button', { name: 'Save audio' }).click();
    await page.getByText('Audio saved to this organization.').waitFor();
    assert.equal(uploadRequests, 1);
    await page.reload();
    await recent.getByRole('button', { name: `Play ${longName}` }).click();
    await pause.waitFor();
    const foreign = await page.request.get(
      `${portal}/api/organizations/foreign/audio-assets/sample/content`,
    );
    assert.equal(foreign.status(), 403);
    await page.reload();
    await page.route('**/audio-assets/sample/content', (route) => route.abort());
    await recent.getByRole('button', { name: `Play ${longName}` }).click();
    await recent.getByText('Could not play this audio.', { exact: false }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Retry loading the library' }).count(), 0);
    process.stdout.write(
      'Desktop keyboard transport, upload, refresh, organization denial and playback error verified\n',
    );

    const campaign = await openPage(
      desktop,
      { viewport: { width: 1440, height: 1024 } },
      'campaigns',
    );
    await campaign.getByRole('button', { name: 'Create campaign' }).click();
    await campaign.getByRole('button', { name: 'Continue' }).click();
    await campaign.getByText('Enter a campaign name', { exact: false }).waitFor();
    await campaign.getByLabel('Campaign name', { exact: true }).fill('Pilot draft');
    await campaign.getByRole('button', { name: 'Continue' }).click();
    await campaign.locator('#campaign-audio').selectOption('sample');
    await campaign.getByRole('button', { name: `Play ${longName}` }).click();
    await campaign.waitForFunction(
      () => globalThis.document.querySelector('.campaign-builder audio')?.currentTime > 0,
    );
    await campaign.getByRole('button', { name: 'Continue' }).click();
    await campaign.getByRole('checkbox', { name: /Pilot members/ }).check();
    await campaign.getByRole('button', { name: 'Continue' }).click();
    await campaign.getByRole('button', { name: 'Continue' }).click();
    await campaign.evaluate(() => globalThis.scrollTo(0, 0));
    for (const width of [320, 360, 375, 390, 414, 768, 1024, 1280, 1440, 1920]) {
      await campaign.setViewportSize({ width, height: 1024 });
      await campaign.evaluate(() => globalThis.scrollTo(0, 0));
      const layout = await campaign.evaluate(() => {
        const doc = globalThis.document;
        const heading = doc.querySelector('main h1').getBoundingClientRect();
        const header = doc.querySelector('.app-topbar').getBoundingClientRect();
        return {
          overflow: doc.documentElement.scrollWidth - globalThis.innerWidth,
          unobscured: heading.top >= header.bottom,
        };
      });
      assert.ok(
        layout.overflow <= 1 && layout.unobscured,
        `Campaign layout at ${width}px: ${JSON.stringify(layout)}`,
      );
      if (width === 390 || width === 1440) {
        await campaign.waitForFunction((mobile) => {
          const sidebar = globalThis.document.querySelector('.app-sidebar').getBoundingClientRect();
          return mobile ? sidebar.right <= 0 : sidebar.left >= -1;
        }, width === 390);
        await campaign.screenshot({
          path: `audio-browser-artifacts/campaign-wizard-${width}.png`,
          fullPage: true,
        });
      }
    }
    await campaign.setViewportSize({ width: 390, height: 700 });
    await campaign.getByRole('button', { name: 'Back' }).click();
    await campaign.getByRole('button', { name: 'Continue' }).click();
    await campaign.waitForFunction(() => {
      const header = globalThis.document.querySelector('.app-topbar')?.getBoundingClientRect();
      const cancel = globalThis.document
        .querySelector('.campaign-builder__cancel')
        ?.getBoundingClientRect();
      const active = globalThis.document.activeElement;
      return (
        header &&
        cancel &&
        cancel.top >= header.bottom &&
        active?.textContent?.includes('Step 5 of 5') &&
        active.getBoundingClientRect().top >= header.bottom
      );
    });
    await campaign.getByRole('button', { name: 'Save draft' }).click();
    await campaign.getByRole('button', { name: 'Check readiness' }).click();
    await campaign.getByText('Choose a schedule before execution.').waitFor();
    assert.equal(campaigns.length, 1);
    assert.deepEqual(campaigns[0].audienceGroupIds, ['members']);
    assert.equal(campaigns[0].audioAssetId, 'sample');
    assert.equal(campaigns[0].status, 'DRAFT');
    process.stdout.write(
      'Campaign wizard, audio preview, 10 viewport widths, save and preflight verified\n',
    );
    await campaign.context().close();
  } finally {
    await desktop.close();
  }

  const mobile = await webkit.launch();
  try {
    const page = await openLibrary(mobile, {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const sample = page.getByRole('listitem').filter({ hasText: longName });
    await verifyFreshHeading(page, 390);
    await sample.getByText('0:00 / 0:09', { exact: true }).waitFor();
    await page.screenshot({
      path: 'audio-browser-artifacts/audio-after-mobile-webkit.png',
      fullPage: true,
    });
    const scrolled = await page.evaluate(async () => {
      globalThis.scrollTo(0, 100);
      await new Promise((resolve) => globalThis.requestAnimationFrame(resolve));
      return {
        scrollY: globalThis.scrollY,
        topbarTop: globalThis.document.querySelector('.app-topbar').getBoundingClientRect().top,
      };
    });
    assert.ok(scrolled.scrollY > 0, 'Mobile content scrolls');
    assert.equal(scrolled.topbarTop, 0, 'Mobile navigation stays pinned when scrolling');
    await sample.getByRole('button', { name: `Play ${longName}` }).tap();
    await sample.getByRole('button', { name: `Pause ${longName}` }).waitFor();
    await page.waitForFunction(
      () =>
        globalThis.document.querySelector('audio[aria-label^="Playback engine for Welcome"]')
          ?.currentTime > 0,
    );
    process.stdout.write('Mobile WebKit playback verified\n');
  } finally {
    await mobile.close();
  }
} finally {
  web.kill();
  api.closeAllConnections();
  api.close();
}

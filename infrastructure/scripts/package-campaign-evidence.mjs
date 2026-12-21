import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CAMPAIGN_WIDTHS = [320, 390, 768, 1024, 1440, 1920];
export const SCREENSHOT_FAMILIES = [
  'campaign-dashboard',
  'campaign-builder',
  'campaign-detail',
];
export const STATE_SCREENSHOTS = [
  'campaign-detail-loading-1440.png',
  'campaign-readiness-rejected-1440.png',
  'campaign-readiness-ready-1440.png',
  'campaign-launch-modal-1440.png',
  'campaign-launch-rejected-1440.png',
];

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function screenshotNames() {
  return [
    ...SCREENSHOT_FAMILIES.flatMap((family) =>
      CAMPAIGN_WIDTHS.map((width) => `${family}-${width}.png`),
    ),
    ...STATE_SCREENSHOTS,
  ];
}

export function viewportMatrix() {
  return {
    widths: CAMPAIGN_WIDTHS,
    families: Object.fromEntries(
      SCREENSHOT_FAMILIES.map((family) => [
        family,
        CAMPAIGN_WIDTHS.map((width) => `${family}-${width}.png`),
      ]),
    ),
    states: STATE_SCREENSHOTS,
  };
}

export function pngDimensions(buffer) {
  if (
    buffer.length < 24 ||
    buffer.readUInt32BE(0) !== 0x89504e47 ||
    buffer.readUInt32BE(4) !== 0x0d0a1a0a ||
    buffer.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    throw new Error('Contact-sheet input is not a PNG');
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function assertSyntheticManifest(manifest) {
  if (manifest?.synthetic !== true) {
    throw new Error('Campaign evidence must come from a synthetic browser fixture');
  }
  const assertions = manifest.assertions;
  if (
    !assertions ||
    assertions.callPlacementRequests !== 0 ||
    assertions.chargeRequests !== 0
  ) {
    throw new Error('Campaign evidence contains a provider call or charge request');
  }
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

async function filesIn(directory) {
  return (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

async function main() {
  const directory = resolve(process.argv[2] ?? 'campaign-browser-artifacts');
  const releaseSha = process.argv[3] ?? process.env.GITHUB_SHA;
  const runId = process.argv[4] ?? process.env.GITHUB_RUN_ID ?? null;
  const playwrightModule = process.env.PLAYWRIGHT_MODULE;
  if (!/^[0-9a-f]{40}$/.test(releaseSha ?? '')) {
    throw new Error('A full release SHA is required');
  }
  if (!playwrightModule) {
    throw new Error('PLAYWRIGHT_MODULE is required to render the contact sheet');
  }

  const browserManifest = JSON.parse(
    await readFile(resolve(directory, 'manifest.json'), 'utf8'),
  );
  assertSyntheticManifest(browserManifest);

  const expectedScreenshots = screenshotNames();
  const existing = new Set(await filesIn(directory));
  for (const name of expectedScreenshots) {
    if (!existing.has(name)) throw new Error(`Campaign screenshot is missing: ${name}`);
  }

  const imageCards = [];
  for (const name of expectedScreenshots) {
    const buffer = await readFile(resolve(directory, name));
    const dimensions = pngDimensions(buffer);
    imageCards.push(`
      <figure>
        <figcaption>${escapeHtml(name)} — ${dimensions.width}×${dimensions.height}</figcaption>
        <img src="data:image/png;base64,${buffer.toString('base64')}" alt="${escapeHtml(name)}">
      </figure>
    `);
  }
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Synthetic Campaigns browser evidence</title>
<style>
  :root { color-scheme: light; font: 14px system-ui, sans-serif; }
  body { margin: 24px; background: #f5f7fb; color: #172033; }
  h1 { margin: 0 0 8px; }
  p { margin: 4px 0 20px; color: #4c5870; }
  section { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
  figure { margin: 0; padding: 12px; background: white; border: 1px solid #d9dfeb; border-radius: 8px; }
  figcaption { margin-bottom: 8px; font-weight: 600; }
  img { display: block; width: 100%; height: auto; }
</style>
</head>
<body>
<h1>Synthetic Campaigns browser evidence</h1>
<p>Release ${escapeHtml(releaseSha)} · no provider calls or charges</p>
<section>${imageCards.join('\n')}</section>
</body>
</html>
`;
  await writeFile(resolve(directory, 'contact-sheet.html'), html);

  const { chromium } = await import(pathToFileURL(playwrightModule).href);
  const browser = await chromium.launch(
    process.env.PLAYWRIGHT_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }
      : {},
  );
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1024 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({
      path: resolve(directory, 'contact-sheet.png'),
      fullPage: true,
    });
  } finally {
    await browser.close();
  }

  const matrix = viewportMatrix();
  await writeFile(
    resolve(directory, 'viewport-matrix.json'),
    `${JSON.stringify(matrix, null, 2)}\n`,
  );
  await writeFile(resolve(directory, 'release-sha.txt'), `${releaseSha}\n`);

  const metadataFiles = (await filesIn(directory)).filter(
    (name) => name !== 'SHA256SUMS' && name !== 'evidence-manifest.json',
  );
  const evidenceManifest = {
    schemaVersion: 1,
    artifactType: 'truevine-campaigns-browser-evidence',
    synthetic: true,
    releaseSha,
    workflowRunId: runId,
    generatedAt: new Date().toISOString(),
    viewportMatrix: 'viewport-matrix.json',
    contactSheet: {
      html: 'contact-sheet.html',
      png: 'contact-sheet.png',
    },
    safetyAssertions: browserManifest.assertions,
    files: [],
  };
  for (const name of metadataFiles) {
    const buffer = await readFile(resolve(directory, name));
    evidenceManifest.files.push({
      path: name,
      bytes: buffer.length,
      sha256: sha256(buffer),
    });
  }
  await writeFile(
    resolve(directory, 'evidence-manifest.json'),
    `${JSON.stringify(evidenceManifest, null, 2)}\n`,
  );

  const checksumFiles = (await filesIn(directory)).filter((name) => name !== 'SHA256SUMS');
  const checksums = [];
  for (const name of checksumFiles) {
    const buffer = await readFile(resolve(directory, name));
    checksums.push(`${sha256(buffer)}  ${name}`);
  }
  await writeFile(resolve(directory, 'SHA256SUMS'), `${checksums.sort().join('\n')}\n`);
  process.stdout.write(
    `Packaged ${checksumFiles.length} private Campaigns evidence files for ${releaseSha}\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

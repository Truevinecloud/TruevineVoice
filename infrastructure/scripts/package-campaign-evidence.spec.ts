import { describe, expect, it } from 'vitest';

import {
  CAMPAIGN_WIDTHS,
  SCREENSHOT_FAMILIES,
  assertSyntheticManifest,
  pngDimensions,
  screenshotNames,
  viewportMatrix,
} from './package-campaign-evidence.mjs';

describe('Campaign evidence packaging', () => {
  it('defines the complete responsive screenshot matrix', () => {
    expect(screenshotNames()).toHaveLength(23);
    expect(viewportMatrix().widths).toEqual(CAMPAIGN_WIDTHS);
    for (const family of SCREENSHOT_FAMILIES) {
      expect(viewportMatrix().families[family]).toHaveLength(CAMPAIGN_WIDTHS.length);
    }
  });

  it('rejects non-synthetic or unsafe browser evidence', () => {
    expect(() => assertSyntheticManifest({ synthetic: false })).toThrow('synthetic');
    expect(() =>
      assertSyntheticManifest({
        synthetic: true,
        assertions: { callPlacementRequests: 1, chargeRequests: 0 },
      }),
    ).toThrow('provider call');
    expect(() =>
      assertSyntheticManifest({
        synthetic: true,
        assertions: { callPlacementRequests: 0, chargeRequests: 1 },
      }),
    ).toThrow('charge request');
  });

  it('reads PNG dimensions without trusting filenames', () => {
    const png = Buffer.alloc(24);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(0x0d0a1a0a, 4);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(320, 16);
    png.writeUInt32BE(1024, 20);
    expect(pngDimensions(png)).toEqual({ width: 320, height: 1024 });
    expect(() => pngDimensions(Buffer.alloc(24))).toThrow('not a PNG');
  });
});

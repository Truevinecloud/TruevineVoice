import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AnalyticsExpenditure } from './analytics-parts';

describe('AnalyticsExpenditure', () => {
  it('shows the exact authorized estimate, actual spend and minor-unit difference', () => {
    const markup = renderToStaticMarkup(
      <AnalyticsExpenditure
        estimated={{ amountMinor: '3000', currency: 'UGX' }}
        actual={{ amountMinor: '2500', currency: 'UGX' }}
      />,
    );

    expect(markup).toContain('Estimated spend');
    expect(markup).toContain('UGX 3,000');
    expect(markup).toContain('Actual spend');
    expect(markup).toContain('UGX 2,500');
    expect(markup).toContain('UGX -500');
    expect(markup).toContain('Actual spend excludes reversed charges');
  });

  it('does not invent an estimate when authorization evidence is unavailable', () => {
    const markup = renderToStaticMarkup(
      <AnalyticsExpenditure
        estimated={null}
        actual={{ amountMinor: '2500', currency: 'UGX' }}
      />,
    );

    expect(markup).toContain('An earlier estimate is unavailable');
    expect(markup).not.toContain('Estimated spend');
    expect(markup).toContain('Actual spend excludes reversed charges');
  });
});

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SocialAuthOptions } from './SocialAuthOptions';

describe('SocialAuthOptions', () => {
  it('renders Google and WhatsApp as disabled placeholder buttons with sized icons', () => {
    const markup = renderToStaticMarkup(<SocialAuthOptions />);

    expect(markup).toContain('Continue with Google');
    expect(markup).toContain('Continue with WhatsApp');
    expect(markup).toContain('Google authentication is coming soon');
    expect(markup).toContain('WhatsApp authentication is coming soon');

    // Both buttons are disabled placeholders: no OAuth is implemented yet.
    expect(markup.match(/<button\b[^>]*\bdisabled\b/g)).toHaveLength(2);

    // Icons carry explicit dimensions so they can never render at their
    // intrinsic SVG size (the original FE-002 defect).
    expect(markup.match(/<svg\b[^>]*width="20"[^>]*height="20"/g)).toHaveLength(2);
    expect(markup).toContain('h-5 w-5 shrink-0');
  });

  it('keeps each Coming Soon indicator as its own badge element', () => {
    const markup = renderToStaticMarkup(<SocialAuthOptions />);

    expect(markup.match(/Coming Soon/g)).toHaveLength(2);
    expect(markup.match(/rounded-full/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import AdminHomePage from './page';

describe('Operations Admin page', () => {
  it('renders the dedicated platform sign-in before authentication', () => {
    const markup = renderToStaticMarkup(<AdminHomePage />);

    expect(markup).toContain('Platform Administration');
    expect(markup).toContain('Authorized personnel only');
    expect(markup).not.toContain('PLATFORM OPERATIONS');
  });

  it('does not render the operations console to an unauthenticated visitor', () => {
    const markup = renderToStaticMarkup(<AdminHomePage />);

    expect(markup).toContain('Platform Administration');
    expect(markup).not.toContain('Monitor service health');
  });
});

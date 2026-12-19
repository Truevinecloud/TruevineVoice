# W1-11 browser acceptance evidence

Captured locally on 2026-12-19 with `npm run test:w1-11:browser`.

## Matrix

| Surface | 320px | 390px | 768px | 1024px | 1440px |
| --- | --- | --- | --- | --- | --- |
| Public customer portal | pass | pass | pass | pass | pass |
| Authenticated customer app shell | pass | pass | pass | pass | pass |
| Admin portal (`/admin`) | pass | pass | pass | pass | pass |

The 15 PNG files in this directory are the screenshot evidence for the matrix.
The browser run also verified no horizontal overflow and no browser console
errors on each page.

## Accessibility and interaction checks

- Customer and Admin skip-to-content links are present and focusable.
- The public customer homepage also has a skip-to-content link targeting its
  `main-content` landmark.
- Keyboard Tab moves focus to a visible element.
- Customer and Admin mobile navigation drawers have dialog semantics.
- Opening each drawer moves focus to its close control.
- Forward and reverse Tab remain contained in each drawer.
- Escape closes each drawer and restores focus to its menu trigger.
- `@truevine/ui` Modal and ConfirmationDialog focus trapping, Escape handling,
  backdrop close, ARIA attributes and focus restoration are covered by the UI
  unit suite (38/38).

The local run used the installed Google Chrome executable through Playwright
because the managed Chromium download was unavailable in the constrained
environment. No production network, provider, payment or wallet operation was
performed.

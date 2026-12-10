// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  ensureCsrfToken: vi.fn(async () => undefined),
  messageFor: vi.fn(() => 'Request failed.'),
  request: vi.fn(),
}));

import { CreateAccountSection, SignInForm } from './SignInForm';

describe('SignInForm', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('renders forgot-password navigation and a visibility toggle for the password', () => {
    act(() => root.render(<SignInForm />));

    const forgot = [...container.querySelectorAll('a')].find(
      (anchor) => anchor.textContent === 'Forgot password?',
    );
    expect(forgot?.getAttribute('href')).toBe('/forgot-password');

    const password = container.querySelector<HTMLInputElement>('#password');
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="Show password"]');
    expect(password?.type).toBe('password');
    expect(toggle).not.toBeNull();

    act(() => toggle?.click());
    expect(password?.type).toBe('text');
  });

  it('renders social options as disabled placeholders', () => {
    act(() => root.render(<SignInForm />));

    const social = [...container.querySelectorAll('button')].filter((button) =>
      button.textContent?.includes('Continue with'),
    );
    expect(social).toHaveLength(2);
    expect(social.every((button) => button.disabled)).toBe(true);
  });

  it('prominently links to registration instead of hiding it in a footer link', () => {
    act(() => root.render(<CreateAccountSection />));

    expect(container.textContent).toContain('New to Truevine Voice?');

    const create = [...container.querySelectorAll('a')].find(
      (anchor) => anchor.textContent === 'Create an account',
    );
    expect(create?.getAttribute('href')).toBe('/sign-up');
  });
});

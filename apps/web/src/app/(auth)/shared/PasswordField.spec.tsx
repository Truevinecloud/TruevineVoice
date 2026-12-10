// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PasswordField } from './PasswordField';

describe('PasswordField', () => {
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

  it('toggles password visibility with an accessible pressed-state button', () => {
    act(() => {
      root.render(
        <PasswordField
          id="password"
          name="password"
          label="Password"
          autoComplete="current-password"
          value="secret-password"
          onChange={vi.fn()}
        />,
      );
    });

    const input = container.querySelector<HTMLInputElement>('#password');
    const toggle = container.querySelector<HTMLButtonElement>('button[type="button"]');

    expect(input?.type).toBe('password');
    expect(toggle?.getAttribute('aria-label')).toBe('Show password');
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');

    act(() => toggle?.click());
    expect(input?.type).toBe('text');
    expect(toggle?.getAttribute('aria-label')).toBe('Hide password');
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');

    act(() => toggle?.click());
    expect(input?.type).toBe('password');
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps the label association and name the forms already relied on', () => {
    act(() => {
      root.render(
        <PasswordField
          id="confirmation"
          name="confirmation"
          label="Confirm password"
          autoComplete="new-password"
          value=""
          onChange={vi.fn()}
        />,
      );
    });

    const label = container.querySelector('label');
    const input = container.querySelector<HTMLInputElement>('#confirmation');

    expect(label?.getAttribute('for')).toBe('confirmation');
    expect(label?.textContent).toBe('Confirm password');
    expect(input?.name).toBe('confirmation');
    expect(input?.autocomplete).toBe('new-password');
  });
});

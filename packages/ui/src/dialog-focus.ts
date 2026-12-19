import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'area[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Provide the keyboard and focus lifecycle shared by modal primitives.
 *
 * The hook intentionally does not render a portal or change the surrounding
 * page. Consumers own their overlay markup and can therefore theme it per
 * application while retaining the same WCAG interaction contract.
 */
export function useDialogFocus(
  isOpen: boolean,
  onClose: () => void,
  dialogRef: RefObject<HTMLElement | null>,
): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const dialog = dialogRef.current;
    if (!dialog) return;

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getFocusable = (): HTMLElement[] =>
      Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => !element.hidden,
      );

    const focusable = getFocusable();
    (focusable[0] ?? dialog).focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const currentFocusable = getFocusable();
      if (currentFocusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = currentFocusable[0];
      const last = currentFocusable.at(-1);
      if (!first || !last) return;

      if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
        return;
      }

      const currentIndex = currentFocusable.indexOf(
        document.activeElement as HTMLElement,
      );
      if (currentIndex < 0) {
        event.preventDefault();
        first.focus();
        return;
      }

      // jsdom does not move focus on Tab, so handle all focus movement here.
      event.preventDefault();
      if (event.shiftKey) {
        const targetIndex = currentIndex <= 0 ? currentFocusable.length - 1 : currentIndex - 1;
        currentFocusable[targetIndex]?.focus();
      } else {
        const targetIndex =
          currentIndex >= currentFocusable.length - 1 ? 0 : currentIndex + 1;
        currentFocusable[targetIndex]?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [dialogRef, isOpen]);
}

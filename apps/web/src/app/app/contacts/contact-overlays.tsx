'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Small Lucide-style inline icons for the contacts directory.
 *
 * Hand-drawn paths in the same 24px stroke style instead of a new icon
 * dependency: the web app intentionally ships without an icon package, and
 * these few glyphs are the whole surface the directory needs.
 */
const PATHS: Readonly<Record<string, ReactNode>> = {
  plus: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  upload: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m17 8-5-5-5 5" />
      <path d="M12 3v12" />
    </>
  ),
  download: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </>
  ),
  x: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  more: (
    <>
      <circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  copy: (
    <>
      <rect width="14" height="14" x="8" y="8" rx="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </>
  ),
  eye: (
    <>
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  pencil: (
    <>
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </>
  ),
  ban: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="m4.9 4.9 14.2 14.2" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </>
  ),
  shield: (
    <>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  filter: <path d="M22 3H2l8 9.46V19l4 2v-8.54Z" />,
  refresh: (
    <>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </>
  ),
  audio: (
    <>
      <circle cx="12" cy="14" r="7" />
      <path d="M16 12a4 4 0 0 0-8 0" />
    </>
  ),
  mic: (
    <>
      <circle cx="12" cy="10" r="2.5" fill="currentColor" stroke="none" />
      <path d="M12 14v4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-4z" />
    </>
  ),
  alert: (
    <>
      <path d="M12 2l-4 16h8z" />
      <circle cx="12" cy="13" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  volume: (
    <>
      <path d="M3 9v6h4l5 5V4L7 9H3" />
      <circle cx="11" cy="11" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  volumeOff: (
    <>
      <path d="M3 9v6h4l5 5V4L7 9H3" />
      <circle cx="11" cy="11" r="1" fill="currentColor" stroke="none" />
      <path d="M9.5 5.5l11 11" />
    </>
  ),
};

export type ContactIconName = keyof typeof PATHS;

export function ContactIcon({
  name,
  size = 16,
}: {
  readonly name: ContactIconName;
  readonly size?: number;
}): React.JSX.Element {
  return (
    <svg
      className="contact-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** Initials avatar derived from the display name, falling back to the phone. */
export function ContactAvatar({
  name,
  phone,
}: {
  readonly name: string | null;
  readonly phone: string;
}): React.JSX.Element {
  const source = (name ?? '').trim() || phone.replace(/\D/g, '');
  const initials = (name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('');
  return (
    <span className="contact-avatar" aria-hidden="true">
      {initials || source.slice(-2) || '?'}
    </span>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog shell: Escape/backdrop close, focus trap, focus restoration,
 * and body scroll lock. Used for the add/edit and import dialogs; the shared
 * ConfirmDialog continues to cover simple confirmations.
 */
export function DialogShell({
  title,
  description,
  onClose,
  children,
  labelledBy,
  className = '',
}: {
  readonly title: string;
  readonly description?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly labelledBy?: string;
  readonly className?: string;
}): React.JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  const titleId = `${labelledBy ?? 'contact-dialog'}-title`;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusInitial = () => {
      const target =
        node?.querySelector<HTMLElement>(FOCUSABLE) ?? (node as HTMLElement | null);
      target?.focus();
    };
    focusInitial();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      event.stopPropagation();
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, []);

  return (
    <div
      className="dialog-backdrop contact-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className={`dialog contact-dialog ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="contact-dialog__header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button
            type="button"
            className="contact-icon-button"
            onClick={onClose}
            aria-label={`Close ${title}`}
          >
            <ContactIcon name="x" />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

/** Right-side details drawer on desktop; full-screen sheet on small screens. */
export function DrawerShell({
  title,
  onClose,
  children,
  className = '',
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly className?: string;
}): React.JSX.Element {
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    node?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, []);

  return (
    <div
      className="dialog-backdrop contact-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={ref}
        className={`contact-drawer ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        {children}
      </section>
    </div>
  );
}

export interface ContactMenuItem {
  readonly key: string;
  readonly label: string;
  readonly icon?: ContactIconName;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  /** Why the action is unavailable; shown under the label when disabled. */
  readonly disabledReason?: string;
  readonly onSelect?: () => void;
}

/**
 * Per-row actions menu. Keyboard: Enter/Space/Arrow keys open and move,
 * Escape closes and returns focus to the trigger; pointer users get
 * outside-click dismissal. Disabled items stay discoverable with a reason.
 * The menu panel is rendered via a portal to prevent table layout shifts
 * and nested scrolling. Position is calculated to stay within viewport.
 */
export function ActionsMenu({
  label,
  items,
}: {
  readonly label: string;
  readonly items: readonly ContactMenuItem[];
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  // Calculate panel position when opened
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !panelRef.current) return;
    const button = buttonRef.current;
    const panel = panelRef.current;
    const rect = button.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let left = rect.right - panelRect.width;
    let top = rect.bottom + 4; // 4px gap

    // Adjust if panel would overflow right edge
    if (left + panelRect.width > viewportWidth - 8) {
      left = viewportWidth - panelRect.width - 8;
    }
    // Adjust if panel would overflow left edge
    if (left < 8) {
      left = 8;
    }
    // Adjust if panel would overflow bottom edge (flip upward)
    if (top + panelRect.height > viewportHeight - 8) {
      top = rect.top - panelRect.height - 4;
    }
    // Ensure top is not negative
    if (top < 8) {
      top = 8;
    }

    setPanelStyle({ left: `${left}px`, top: `${top}px` });
  }, [open]);

  function enabledItems(): HTMLButtonElement[] {
    return [
      ...(panelRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[data-contact-menu-item]:not([disabled])',
      ) ?? []),
    ];
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const list = enabledItems();
    if (list.length === 0) return;
    const current = document.activeElement as HTMLButtonElement;
    const index = list.indexOf(current);
    if (event.key === 'Home') list[0]!.focus();
    else if (event.key === 'End') list[list.length - 1]!.focus();
    else if (event.key === 'ArrowDown')
      list[index === list.length - 1 || index === -1 ? 0 : index + 1]!.focus();
    else list[index <= 0 ? list.length - 1 : index - 1]!.focus();
  }

  function choose(item: ContactMenuItem) {
    setOpen(false);
    item.onSelect?.();
  }

  const panel = open ? (
    <div
      ref={panelRef}
      className="contact-actions-menu__panel"
      role="menu"
      aria-label={label}
      style={panelStyle}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          data-contact-menu-item=""
          className={item.danger ? 'is-danger' : undefined}
          disabled={item.disabled}
          aria-disabled={item.disabled || undefined}
          title={item.disabledReason}
          onClick={() => choose(item)}
        >
          <span className="contact-actions-menu__label">
            {item.icon && <ContactIcon name={item.icon} size={15} />}
            {item.label}
          </span>
          {item.disabled && item.disabledReason && (
            <span className="contact-actions-menu__reason">{item.disabledReason}</span>
          )}
        </button>
      ))}
    </div>
  ) : null;

  return (
    <div className="contact-actions-menu" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        className="contact-icon-button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            enabledItems()[0]?.focus();
          }
        }}
      >
        <ContactIcon name="more" />
      </button>
      {panel && createPortal(panel, document.body)}
    </div>
  );
}

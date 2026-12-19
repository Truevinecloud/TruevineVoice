'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { canActAsPlatform, PLATFORM_ROLES, type PlatformRole } from '@truevine/auth/client';

import { api } from '../lib/api';

type PlatformMe = { platformRole: PlatformRole | null };
type PlatformLink = {
  label: string;
  href: string;
  permission: Parameters<typeof canActAsPlatform>[1];
  icon:
    | 'operations'
    | 'support'
    | 'technical'
    | 'audit'
    | 'settings'
    | 'billing'
    | 'admins'
    | 'organizations'
    | 'users'
    | 'roles';
};

const PLATFORM_LINKS: readonly PlatformLink[] = [
  { label: 'Operations', href: '/', permission: 'platform:operations:read', icon: 'operations' },
  {
    label: 'Organizations',
    href: '/organizations',
    permission: 'platform:tenant:read',
    icon: 'organizations',
  },
  { label: 'Support', href: '/support', permission: 'platform:support:read', icon: 'support' },
  {
    label: 'Technical',
    href: '/technical',
    permission: 'platform:technical:read',
    icon: 'technical',
  },
  { label: 'Audit', href: '/auditor', permission: 'platform:audit:read', icon: 'audit' },
  { label: 'Settings', href: '/settings', permission: 'platform:payments:read', icon: 'settings' },
  { label: 'Billing', href: '/billing', permission: 'platform:billing:read', icon: 'billing' },
  {
    label: 'Platform Admins',
    href: '/platform-admin',
    permission: 'platform:admin:manage',
    icon: 'admins',
  },
  {
    label: 'Customer Users',
    href: '/users',
    permission: 'platform:admin:manage',
    icon: 'users',
  },
  {
    label: 'Roles & Permissions',
    href: '/roles',
    permission: 'platform:admin:manage',
    icon: 'roles',
  },
];

const LINK_ICON_PATHS: Record<PlatformLink['icon'], ReactNode> = {
  operations: (
    <>
      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
    </>
  ),
  support: (
    <>
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
    </>
  ),
  technical: (
    <>
      <path d="M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 0 0 6-6L14 13l-3-3 3.7-3.7Z" />
    </>
  ),
  audit: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
    </>
  ),
  settings: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </>
  ),
  billing: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
    </>
  ),
  admins: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  organizations: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 8h10M7 12h10M7 16h6" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="7" r="4" />
      <path d="M3 21v-2a6 6 0 0 1 12 0v2" />
      <path d="M16 4.5a4 4 0 0 1 0 7.5" />
      <path d="M19 21v-2a5 5 0 0 0-2-4" />
    </>
  ),
  roles: (
    <>
      <path d="M12 2 4 5v6c0 5 3.4 9.2 8 11 4.6-1.8 8-6 8-11V5l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
};

function LinkIcon({ icon }: { icon: PlatformLink['icon'] }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="platform-shell-link-icon"
    >
      {LINK_ICON_PATHS[icon]}
    </svg>
  );
}

export function isPlatformNavItemActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

export function platformNavigationItems(role: PlatformRole | null): readonly PlatformLink[] {
  if (!role || !PLATFORM_ROLES.includes(role)) return [];
  return PLATFORM_LINKS.filter(
    (item) =>
      canActAsPlatform(role, item.permission) &&
      !(role === 'TECHNICAL_ADMIN' && item.href === '/auditor'),
  );
}

export function PlatformShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<PlatformRole | null>(null);
  const [checked, setChecked] = useState(false);
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const sidebar = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const me = await api<PlatformMe>('/me');
        if (active)
          setRole(
            me.platformRole && PLATFORM_ROLES.includes(me.platformRole) ? me.platformRole : null,
          );
      } catch {
        if (active) setRole(null);
      } finally {
        if (active) setChecked(true);
      }
    };
    void refresh();
    window.addEventListener('truevine:session-changed', refresh);
    return () => {
      active = false;
      window.removeEventListener('truevine:session-changed', refresh);
    };
  }, []);

  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      if (toggle.current) toggle.current.focus();
      return;
    }
    const closeButton = sidebar.current?.querySelector<HTMLButtonElement>(
      '.platform-sidebar-close',
    );
    closeButton?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        sidebar.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), select:not(:disabled), input:not(:disabled)',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, toggle, sidebar]);

  const items = platformNavigationItems(role);

  async function signOut() {
    setSigningOut(true);
    setSignOutError('');
    try {
      await api('/auth/sign-out', { method: 'POST' });
      setRole(null);
      window.dispatchEvent(new Event('truevine:session-changed'));
      router.replace('/');
      router.refresh();
    } catch {
      setSignOutError('Sign out failed. Your session may still be active. Please retry.');
    } finally {
      setSigningOut(false);
    }
  }

  if (checked && !role) {
    // No platform session: no sidebar, no mobile header, no empty shell
    // space. The page (usually the dedicated sign-in) owns the full width.
    return (
      <>
        <a className="platform-skip-link" href="#main-content">
          Skip to main content
        </a>
        <main
          className="platform-main platform-main--unauthenticated"
          id="main-content"
          tabIndex={-1}
        >
          {children}
        </main>
      </>
    );
  }

  return (
    <div className="platform-app-shell">
      <a className="platform-skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="platform-mobile-header">
        <Link className="platform-shell-brand" href="/">
          Truevine Voice <span>Platform</span>
        </Link>
        {checked && role && items.length > 0 && (
          <button
            ref={toggle}
            className="platform-shell-toggle"
            type="button"
            aria-controls="platform-sidebar"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? 'Close menu' : 'Menu'}
          </button>
        )}
      </header>

      <aside
        ref={sidebar}
        id="platform-sidebar"
        className="platform-sidebar"
        data-open={open}
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        aria-label="Platform administration"
      >
        <div className="platform-sidebar-header">
          <Link className="platform-shell-brand" href="/">
            Truevine Voice <span>Platform</span>
          </Link>
          {checked && role && items.length > 0 && (
            <button
              className="platform-shell-toggle platform-sidebar-close"
              type="button"
              aria-controls="platform-sidebar"
              aria-expanded={open}
              onClick={() => setOpen(false)}
            >
              Close
            </button>
          )}
        </div>

        {checked && role && items.length > 0 && (
          <>
            <span className="platform-shell-context">Platform administration</span>
            <nav className="platform-sidebar-nav">
              <div className="platform-shell-links">
                {items.map((item) => {
                  const active = isPlatformNavItemActive(pathname, item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="platform-shell-link"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setOpen(false)}
                    >
                      <LinkIcon icon={item.icon} />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            </nav>
            <div className="platform-sidebar-footer">
              <button
                className="platform-shell-signout"
                type="button"
                disabled={signingOut}
                onClick={() => void signOut()}
              >
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
              {signOutError && <p role="alert">{signOutError}</p>}
            </div>
          </>
        )}
      </aside>

      {open && (
        <button
          type="button"
          className="platform-sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        />
      )}

      <main className="platform-main" id="main-content" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

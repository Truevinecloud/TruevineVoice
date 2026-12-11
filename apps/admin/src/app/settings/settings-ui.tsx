import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * Shared chrome for the platform Settings workspace.
 *
 * Pure presentational components only: the pages own access checks and data.
 * Settings is a platform area, so every link here is a platform route and none
 * of them takes an organization id.
 */

export type SettingsSection = 'overview' | 'payments' | 'voice-providers' | 'email-providers';

function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      {children}
    </svg>
  );
}

const SECTION_ICONS: Record<SettingsSection, ReactNode> = {
  overview: (
    <NavIcon>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.24.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
    </NavIcon>
  ),
  payments: (
    <NavIcon>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
    </NavIcon>
  ),
  'voice-providers': (
    <NavIcon>
      <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v1a7 7 0 0 1-14 0v-1" />
      <line x1="12" y1="18" x2="12" y2="22" />
    </NavIcon>
  ),
  'email-providers': (
    <NavIcon>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </NavIcon>
  ),
};

export function SettingsHeader({ title }: { title: string }) {
  return (
    <header className="topbar">
      <div>
        <span className="eyebrow">TRUEVINE VOICE · PLATFORM SETTINGS</span>
        <h1>{title}</h1>
      </div>
      <Link className="quiet-button" href="/">
        Operations home
      </Link>
    </header>
  );
}

export function SettingsNav({ current }: { current: SettingsSection }) {
  const sections: Array<{ key: SettingsSection; href: string; label: string }> = [
    { key: 'overview', href: '/settings', label: 'Settings' },
    { key: 'payments', href: '/settings/payments', label: 'Payment integrations' },
    { key: 'voice-providers', href: '/settings/voice-providers', label: 'Voice Providers' },
    { key: 'email-providers', href: '/settings/email-providers', label: 'Email Providers' },
  ];

  return (
    <nav className="settings-nav mb-5" aria-label="Settings sections">
      {sections.map((section) => (
        <Link
          key={section.key}
          href={section.href}
          aria-current={current === section.key ? 'page' : undefined}
          className="inline-flex items-center gap-1.5"
        >
          {SECTION_ICONS[section.key]}
          {section.label}
        </Link>
      ))}
    </nav>
  );
}

export function SettingsAccessNotice({ status }: { status: number | null }) {
  if (status === 401) {
    return (
      <p className="notice" role="status">
        Sign in with a platform Super Admin account from the <Link href="/">operations home</Link>.
      </p>
    );
  }
  if (status === 403) {
    return (
      <p className="notice" role="status">
        Payment integration settings are available to the platform Super Admin only. Your role does
        not include access to payment-provider credentials.
      </p>
    );
  }
  if (status === 503) {
    return (
      <p className="notice" role="status">
        Settings are temporarily unavailable because the API is not reachable.
      </p>
    );
  }
  if (status !== null) {
    return (
      <p className="notice" role="status">
        Settings could not be loaded. Your account and data are unchanged.
      </p>
    );
  }
  return null;
}

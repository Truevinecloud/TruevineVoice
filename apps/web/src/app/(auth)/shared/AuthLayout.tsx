/**
 * Shared split-screen layout for every authentication screen.
 *
 * Desktop: a dark emerald brand panel (logo, headline, feature highlights,
 * decorative waveform) beside a centred form column capped at ~430px.
 * Mobile/tablet: the brand panel is hidden and a compact brand header sits
 * above the form with 20px page padding, so nothing is squeezed or clipped.
 *
 * Server component: it renders no client behaviour of its own.
 */
import type { ReactNode } from 'react';

export interface AuthLayoutProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly children: ReactNode;
}

function BrandMark({ className }: { readonly className?: string }): React.JSX.Element {
  return (
    <span
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-600 text-white shadow-sm ${className ?? ''}`}
      aria-hidden="true"
    >
      <svg width={22} height={22} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
        <rect x="2.5" y="9" width="2.6" height="6" rx="1.3" />
        <rect x="7.4" y="5" width="2.6" height="14" rx="1.3" />
        <rect x="12.3" y="8" width="2.6" height="8" rx="1.3" />
        <rect x="17.2" y="3.5" width="2.6" height="17" rx="1.3" />
      </svg>
    </span>
  );
}

function BrandLockup({ dark = false }: { readonly dark?: boolean }): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark />
      <span
        className={`text-lg font-bold tracking-tight ${dark ? 'text-white' : 'text-slate-900 dark:text-white'}`}
      >
        Truevine
        <span className={dark ? 'text-brand-300' : 'text-brand-600 dark:text-brand-400'}> Voice</span>
      </span>
    </span>
  );
}

const FEATURES: readonly string[] = [
  'Create and manage voice campaigns',
  'Reach customers efficiently',
  'Monitor campaign performance',
  'Manage your communication budget',
];

function WaveformArt(): React.JSX.Element {
  const bars = [36, 58, 84, 120, 72, 96, 140, 88, 60, 110, 76, 124, 66, 92, 48, 80, 104, 70, 52, 88];
  return (
    <svg
      viewBox="0 0 720 160"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-32 w-full text-white/10"
      aria-hidden="true"
      focusable="false"
    >
      {bars.map((height, index) => (
        <rect
          key={index}
          x={index * 36 + 8}
          y={80 - height / 2}
          width="16"
          height={height}
          rx="8"
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

export function AuthLayout({ title, description, children }: AuthLayoutProps): React.JSX.Element {
  return (
    <main className="auth-main min-h-screen w-full bg-white text-slate-900 lg:grid lg:grid-cols-2 dark:bg-slate-950 dark:text-white">
      <section
        aria-hidden="true"
        className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-brand-950 via-brand-900 to-brand-700 p-10 text-white lg:flex xl:p-14"
      >
        <BrandLockup dark />

        <div className="relative z-10 max-w-lg">
          <h2 className="text-4xl leading-tight font-bold tracking-tight xl:text-5xl">
            Connect with your audience. At scale.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-brand-100 xl:text-lg">
            Truevine Voice helps organisations deliver automated voice calls that remind, announce
            and update customers — in the languages they speak.
          </p>
          <ul className="mt-8 grid gap-3.5">
            {FEATURES.map((feature) => (
              <li key={feature} className="flex items-center gap-3 text-sm font-medium text-brand-50 xl:text-base">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/10 ring-1 ring-white/20">
                  <svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                {feature}
              </li>
            ))}
          </ul>
        </div>

        <WaveformArt />
      </section>

      <section className="flex min-h-screen items-center justify-center px-5 py-10 sm:px-8 lg:min-h-auto lg:py-12">
        <div className="w-full max-w-[430px]">
          <div className="mb-8 lg:hidden">
            <BrandLockup />
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[1.7rem] dark:text-white">
            {title}
          </h1>
          {description !== undefined && (
            <p className="mt-3 mb-8 text-[0.95rem] leading-relaxed text-slate-500 dark:text-slate-400">
              {description}
            </p>
          )}
          {description === undefined && <div className="mb-8" />}

          {children}
        </div>
      </section>
    </main>
  );
}

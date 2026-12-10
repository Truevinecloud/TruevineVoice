/**
 * Placeholder social sign-in options (Google and WhatsApp).
 *
 * Both methods are deliberately disabled: neither OAuth flow exists yet, so
 * these buttons must never grow a click handler until the real integration
 * lands. The icons carry explicit width/height attributes and sit in a fixed
 * 20px container so they cannot render at their intrinsic SVG size again
 * (the original FE-002 defect: no sizing anywhere, icons filled the button).
 */
import type { ReactNode } from 'react';

function GoogleIcon(): ReactNode {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  );
}

function WhatsAppIcon(): ReactNode {
  return (
    <svg
      width={20}
      height={20}
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M20.52 3.48A11.95 11.95 0 0 0 12 0C5.37 0 .5 4.87.5 11.5c0 2.14.56 4.1 1.55 5.83L.5 23.5l6.31-1.65A11.95 11.95 0 0 0 12 24c6.63 0 11.5-4.87 11.5-11.5S18.63 0 12 0zm-4.4 6.53c-.3.12-.6.18-.9.18-.53 0-.99-.31-1.22-.65-.24-.35-.42-.68-.5-.87-.08-.18-.12-.35-.12-.53 0-.18.04-.35.12-.53.21-.47.58-1.2.82-1.6.24-.4.37-.6.45-.71.1-.15.05-.3-.05-.44s-.44-.5-.87-.87c-.4-.33-.77-.5-1.13-.63-.38-.14-.77-.18-1.13-.18-.95 0-1.83.7-2.16 1.23-.1.17-.2.35-.23.52-.1.45-.1.85-.1 1.07 0 .2.06.4.18.57.36.53 1.16 1.52 1.78 2.43.58.85.87 1.23 1.05 1.4.22.22.32.4.38.53.12.25.07.5-.1.7-.17.18-.37.35-.7.45-.8.25-1.8.44-2.8.44-.77 0-1.5-.12-2.17-.44-.32-.16-.57-.28-.75-.4-.36-.24-.72-.5-1.07-.73-.35-.23-.6-.35-.87-.44-.2-.07-.4-.07-.6 0-.24.07-.48.2-.68.37-.2.17-.37.37-.5.57-.12.2-.17.37-.17.5 0 .12.04.25.12.37.1.18.22.35.4.47.16.12.34.2.55.22.4.04.78-.08 1.1-.33.33-.25.57-.53.72-.8.15-.28.17-.52.08-.74-.07-.2-.17-.37-.5-.58-.25-.2-.5-.35-.8-.45-.28-.1-.58-.15-.87-.15-.4-.04-.78-.15-1.13-.2-.3-.1-.55-.28-.77-.5z"
        fill="#25D366"
      />
    </svg>
  );
}

const socialButtonClass =
  'inline-flex h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition disabled:cursor-not-allowed disabled:opacity-70 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100';

export function SocialAuthOptions(): React.JSX.Element {
  return (
    <div className="grid gap-3">
      <button
        type="button"
        className={socialButtonClass}
        disabled
        title="Google authentication is coming soon"
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
          <GoogleIcon />
        </span>
        <span>Continue with Google</span>
        <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:bg-slate-800 dark:text-slate-300">
          Coming Soon
        </span>
      </button>

      <button
        type="button"
        className={socialButtonClass}
        disabled
        title="WhatsApp authentication is coming soon"
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
          <WhatsAppIcon />
        </span>
        <span>Continue with WhatsApp</span>
        <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-slate-500 uppercase dark:bg-slate-800 dark:text-slate-300">
          Coming Soon
        </span>
      </button>
    </div>
  );
}

export function AuthDivider({ children }: { readonly children: string }): React.JSX.Element {
  return (
    <div className="my-6 flex items-center gap-3" aria-hidden="true">
      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
      <span className="text-xs font-medium tracking-wide text-slate-400 uppercase dark:text-slate-500">
        {children}
      </span>
      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
    </div>
  );
}

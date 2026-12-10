/**
 * Shared Tailwind class strings for the authentication screens.
 *
 * One definition per visual role so every auth form (sign-in, registration,
 * password reset, invitation, legal acceptance) renders identical fields,
 * buttons and alerts. Colours come from the `brand` theme tokens declared in
 * `globals.css`, which mirror the existing `--app-brand` palette.
 */

export const labelClass = 'mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200';

export const inputClass =
  'h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 shadow-sm transition placeholder:text-slate-400 focus:border-brand-600 focus:outline-none focus:ring-4 focus:ring-brand-600/15 dark:border-slate-600 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-500';

export const primaryButtonClass =
  'inline-flex h-12 w-full items-center justify-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/30 disabled:cursor-not-allowed disabled:opacity-60';

export const secondaryButtonClass =
  'inline-flex h-12 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-600/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800';

export const linkClass =
  'font-semibold text-brand-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600/40 dark:text-brand-300';

export const hintClass = 'mt-1.5 text-sm text-slate-500 dark:text-slate-400';

export const errorAlertClass =
  'rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200';

export const successAlertClass =
  'rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900 dark:border-brand-800 dark:bg-brand-950/50 dark:text-brand-100';

export const infoAlertClass =
  'rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-100';

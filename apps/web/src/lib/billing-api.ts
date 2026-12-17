import { cookies } from 'next/headers';
import { apiRequest } from './api-target';
import type {
  Billing,
  PublishedVoicePricing,
  Transactions,
  VoiceUsage,
  Wallet,
} from './billing';

/** Session-forwarded, uncached reads; failed reads must never look like an empty wallet. */
async function read<T>(path: string): Promise<T> {
  const token = (await cookies()).get('tv_session')?.value;
  if (!token) throw new Error('Sign in to view billing.');
  const response = await fetch(apiRequest(path), {
    headers: { cookie: `tv_session=${token}` },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Billing information could not be loaded.');
  return response.json() as Promise<T>;
}

interface SectionResult<T> {
  readonly data: T | null;
  readonly error: string | null;
}

interface BillingResult {
  readonly wallet: SectionResult<Wallet>;
  readonly billing: SectionResult<Billing>;
  readonly transactions: SectionResult<Transactions>;
  readonly voiceUsage: SectionResult<VoiceUsage>;
  readonly voicePricing: SectionResult<PublishedVoicePricing>;
}

async function readSection<T>(path: string): Promise<SectionResult<T>> {
  try {
    const data = await read<T>(path);
    // A 2xx with an empty/null/non-object body is not a successful read:
    // presenting it as `{ data: null, error: null }` would leave the section
    // stuck in its loading state (or crash on a non-null assertion). Fail
    // closed as a load error instead, so the operator gets a retry.
    if (data === null || typeof data !== 'object') {
      return { data: null, error: 'Billing information could not be loaded.' };
    }
    return { data, error: null };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return { data: null, error: message };
  }
}

export async function fetchBilling(
  organizationId: string,
  cursor?: string,
  filters?: {
    type?: string;
    status?: string;
    from?: string;
    to?: string;
  },
  voiceUsageCursor?: string,
): Promise<BillingResult> {
  const root = `/organizations/${encodeURIComponent(organizationId)}`;
  const params = new URLSearchParams();
  if (cursor) params.set('cursor', cursor);
  for (const key of ['type', 'status', 'from', 'to'] as const) {
    const value = filters?.[key];
    if (value) params.set(key, value);
  }
  const suffix = params.toString() ? `?${params.toString()}` : '';
  const usageParams = new URLSearchParams();
  if (voiceUsageCursor) usageParams.set('cursor', voiceUsageCursor);
  for (const key of ['from', 'to'] as const) {
    const value = filters?.[key];
    if (value) usageParams.set(key, value);
  }
  const usageSuffix = usageParams.toString() ? `?${usageParams.toString()}` : '';
  const [wallet, billing, transactions, voiceUsage, voicePricing] = await Promise.all([
    readSection<Wallet>(`${root}/wallet`),
    readSection<Billing>(`${root}/billing`),
    readSection<Transactions>(`${root}/wallet/transactions${suffix}`),
    readSection<VoiceUsage>(`${root}/voice-usage${usageSuffix}`),
    readSection<PublishedVoicePricing>(`${root}/voice-pricing`),
  ]);
  return { wallet, billing, transactions, voiceUsage, voicePricing };
}

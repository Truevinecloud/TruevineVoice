'use client';
import { ApiError, request } from './api';

export interface MtnTopUpResult {
  readonly intentId: string;
  readonly organizationId: string;
  readonly amountMinor: string;
  readonly currency: string;
  readonly status: string;
  readonly referenceId: string;
  readonly provider: string | null;
  readonly environment: string | null;
}

export interface MtnTopUpStatus {
  readonly intentId: string;
  readonly status: string;
}

interface PendingMtnTopUp {
  readonly amount: string;
  readonly phoneNumber: string;
  readonly key: string;
}

/**
 * Submit an MTN Mobile Money wallet top-up request.
 *
 * The idempotency key is persisted in session storage before the request is
 * sent and reused on any retry of the same amount/phone number, mirroring
 * `submitTopUpRequest`. Generating a fresh key per submit attempt (the old
 * behaviour) could create a second payment intent — and a second charge —
 * when the first request's outcome was merely unknown to the browser.
 */
export async function submitMtnTopUp(
  organizationId: string,
  amount: string,
  phoneNumber: string,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  send = (path: string, body: unknown) => request<MtnTopUpResult>(path, { method: 'POST', body }),
): Promise<MtnTopUpResult> {
  if (!/^[1-9][0-9]{0,18}$/.test(amount) || BigInt(amount) > 9223372036854775807n)
    throw new ApiError(400, 'invalid_amount', 'Enter a positive whole UGX amount within the supported limit.');
  if (!/^\+?256[0-9]{9}$/.test(phoneNumber))
    throw new ApiError(400, 'invalid_phone_number', 'Enter a valid Ugandan MTN phone number (e.g. +256700000000).');

  const storageKey = `tv:mtn-top-up:${organizationId}`;
  const pending = readPending(storage.getItem(storageKey)) ?? {
    amount,
    phoneNumber,
    key: crypto.randomUUID(),
  };
  if (pending.amount !== amount || pending.phoneNumber !== phoneNumber)
    throw new ApiError(
      409,
      'pending_retry',
      'Retry the previous MTN payment request before submitting a different amount or phone number.',
    );
  storage.setItem(storageKey, JSON.stringify(pending));
  const result = await send(`/organizations/${encodeURIComponent(organizationId)}/payments/mtn/top-up`, {
    amountMinor: amount,
    currency: 'UGX',
    idempotencyKey: pending.key,
    phoneNumber,
  });
  storage.removeItem(storageKey);
  return result;
}

export function fetchMtnTopUpStatus(
  organizationId: string,
  intentId: string,
): Promise<MtnTopUpStatus> {
  return request<MtnTopUpStatus>(
    `/organizations/${encodeURIComponent(organizationId)}/payments/intents/${encodeURIComponent(intentId)}`,
  );
}

/** A corrupted persisted entry cannot be tied to a definite server operation; discard it. */
function readPending(saved: string | null): PendingMtnTopUp | null {
  if (!saved) return null;
  try {
    const parsed = JSON.parse(saved) as Partial<PendingMtnTopUp>;
    if (
      typeof parsed.amount === 'string' &&
      typeof parsed.phoneNumber === 'string' &&
      typeof parsed.key === 'string' &&
      parsed.key.length > 0
    ) {
      return { amount: parsed.amount, phoneNumber: parsed.phoneNumber, key: parsed.key };
    }
  } catch {
    // Fall through: treat unparseable storage as no pending request.
  }
  return null;
}

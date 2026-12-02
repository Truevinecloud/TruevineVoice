'use client';
import { ApiError, request } from './api';

/** Submit an MTN Mobile Money wallet top-up request. */
export async function submitMtnTopUp(
  organizationId: string,
  amount: string,
  phoneNumber: string,
  idempotencyKey: string,
): Promise<{
  readonly intentId: string;
  readonly organizationId: string;
  readonly amountMinor: string;
  readonly currency: string;
  readonly status: string;
  readonly referenceId: string;
  readonly provider: string | null;
  readonly environment: string | null;
}> {
  if (!/^[1-9][0-9]{0,18}$/.test(amount) || BigInt(amount) > 9223372036854775807n)
    throw new ApiError(400, 'invalid_amount', 'Enter a positive whole UGX amount within the supported limit.');
  if (!/^\+?256[0-9]{9}$/.test(phoneNumber))
    throw new ApiError(400, 'invalid_phone_number', 'Enter a valid Ugandan MTN phone number (e.g. +256700000000).');

  return request(`/organizations/${encodeURIComponent(organizationId)}/payments/mtn/top-up`, {
    method: 'POST',
    body: {
      amountMinor: amount,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber,
    },
  });
}

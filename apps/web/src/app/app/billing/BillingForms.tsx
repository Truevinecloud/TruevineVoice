'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { messageFor, request } from '../../../lib/api';
import type { BillingProfile } from '../../../lib/billing';
import { submitTopUpRequest } from '../../../lib/top-up-request';
import { submitMtnTopUp } from '../../../lib/mtn-top-up';

export function TopUpForm({ organizationId }: { readonly organizationId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const amount = String(new FormData(form).get('amount') ?? '').trim();
    setBusy(true);
    setMessage('');
    try {
      const result = await submitTopUpRequest(organizationId, amount, sessionStorage);
      setMessage(
        `Request ${result.id} is pending. No payment was collected and your wallet was not credited.`,
      );
      form.reset();
      router.refresh();
    } catch (error) {
      setMessage(messageFor(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <p>
        Payment collection is not available yet. This records a pending request only; it does not
        add wallet funds.
      </p>
      <label htmlFor="top-up-amount">Amount (UGX)</label>
      <input
        id="top-up-amount"
        name="amount"
        type="text"
        inputMode="numeric"
        pattern="[1-9][0-9]*"
        maxLength={19}
        required
        disabled={busy}
      />
      <button type="submit" disabled={busy}>
        {busy ? 'Saving request…' : 'Request top-up'}
      </button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}

export function BillingProfileForm({
  organizationId,
  profile,
}: {
  readonly organizationId: string;
  readonly profile: BillingProfile | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      await request(`/organizations/${organizationId}/billing`, {
        method: 'PATCH',
        body: { name: data.get('name'), email: data.get('email'), address: data.get('address') },
      });
      setMessage('Billing details saved.');
      router.refresh();
    } catch (error) {
      setMessage(messageFor(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <label htmlFor="billing-name">Billing name</label>
      <input
        id="billing-name"
        name="name"
        maxLength={200}
        required
        defaultValue={profile?.name ?? ''}
        disabled={busy}
      />
      <label htmlFor="billing-email">Billing email</label>
      <input
        id="billing-email"
        name="email"
        type="email"
        maxLength={254}
        required
        defaultValue={profile?.email ?? ''}
        disabled={busy}
      />
      <label htmlFor="billing-address">Billing address</label>
      <textarea
        id="billing-address"
        name="address"
        maxLength={500}
        required
        defaultValue={profile?.address ?? ''}
        disabled={busy}
      />
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save billing details'}
      </button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}

export function MtnTopUpForm({ organizationId }: { readonly organizationId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<{
    readonly intentId: string;
    readonly status: string;
    readonly referenceId: string;
  } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const amount = String(new FormData(form).get('amount') ?? '').trim();
    const phoneNumber = String(new FormData(form).get('phoneNumber') ?? '').trim();
    const idempotencyKey = crypto.randomUUID();

    setBusy(true);
    setMessage('');
    setResult(null);

    try {
      const data = await submitMtnTopUp(organizationId, amount, phoneNumber, idempotencyKey);
      setResult({
        intentId: data.intentId,
        status: data.status,
        referenceId: data.referenceId,
      });
      form.reset();
    } catch (error) {
      setMessage(messageFor(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <p>
        Fund your wallet with MTN Mobile Money. You will be prompted to complete the payment on
        your phone. Sandbox transactions do not move real money.
      </p>
      <label htmlFor="mtn-top-up-amount">Amount (UGX)</label>
      <input
        id="mtn-top-up-amount"
        name="amount"
        type="text"
        inputMode="numeric"
        pattern="[1-9][0-9]*"
        maxLength={19}
        required
        disabled={busy}
      />
      <label htmlFor="mtn-top-up-phone">MTN phone number</label>
      <input
        id="mtn-top-up-phone"
        name="phoneNumber"
        type="tel"
        inputMode="tel"
        pattern="\+?256[0-9]{9}"
        maxLength={15}
        placeholder="+256700000000"
        required
        disabled={busy}
      />
      <button type="submit" disabled={busy}>
        {busy ? 'Requesting payment…' : 'Pay with MTN Mobile Money'}
      </button>
      {message && <p role="alert">{message}</p>}
      {result && (
        <div role="status">
          <p>Payment intent {result.intentId} is <strong>{result.status}</strong>.</p>
          <p>Provider reference: <code>{result.referenceId}</code></p>
          <p>Check your phone to complete the MTN Mobile Money payment.</p>
        </div>
      )}
    </form>
  );
}

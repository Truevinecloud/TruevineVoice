'use client';
import { useState, type FormEvent } from 'react';
import { DialogShell } from '../contacts/contact-overlays';
import { formatUgx } from '../../../lib/billing';
import { messageFor, request } from '../../../lib/api';
import type { BillingProfile } from '../../../lib/billing';
import { submitTopUpRequest } from '../../../lib/top-up-request';
import { fetchMtnTopUpStatus, submitMtnTopUp } from '../../../lib/mtn-top-up';

type Workflow = { organizationId: string; onClose: () => void; onSaved: (notice: string) => void };

export function TopUpForm({ organizationId, onClose, onSaved }: Workflow) {
  const [review, setReview] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const amount = String(new FormData(form).get('amount') ?? '').trim();
    if (review !== amount) {
      setReview(amount);
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await submitTopUpRequest(organizationId, amount, sessionStorage);
      onSaved('Request pending. No payment was collected and your wallet was not credited.');
    } catch (error) {
      setMessage(messageFor(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <DialogShell
      title="Request top-up"
      description="This records a pending request only. It does not collect payment or change your balance."
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit} className="form-stack">
        <div className="field">
          <label htmlFor="top-up-amount">Amount (UGX)</label>
          <input
            id="top-up-amount"
            name="amount"
            onChange={() => {
              setReview('');
              setMessage('');
            }}
            type="text"
            inputMode="numeric"
            pattern="[1-9][0-9]*"
            maxLength={19}
            required
            disabled={busy}
          />
        </div>
        {review && <p role="status">Submit a pending request for {formatUgx(review)}?</p>}
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Saving request...' : review ? 'Confirm request' : 'Review request'}
        </button>
        <button type="button" className="button-secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        {message && (
          <p role="alert" className="form-error">
            {message}
          </p>
        )}
      </form>
    </DialogShell>
  );
}

export function BillingProfileForm({
  organizationId,
  profile,
  onClose,
  onSaved,
}: Workflow & {
  readonly profile: BillingProfile | null;
}) {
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
      onSaved('Billing details saved.');
    } catch (error) {
      setMessage(messageFor(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <DialogShell
      title="Edit billing details"
      description="Update the billing contact for this organization."
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit} className="form-stack">
        <div className="field">
          <label htmlFor="billing-name">Billing name</label>
          <input
            id="billing-name"
            name="name"
            type="text"
            defaultValue={profile?.name ?? ''}
            maxLength={200}
            required
            disabled={busy}
          />
        </div>
        <div className="field">
          <label htmlFor="billing-email">Billing email</label>
          {/* Limits mirror the billing API (email 254, address 500), not the other way round. */}
          <input
            id="billing-email"
            name="email"
            type="email"
            defaultValue={profile?.email ?? ''}
            maxLength={254}
            required
            disabled={busy}
          />
        </div>
        <div className="field">
          <label htmlFor="billing-address">Billing address</label>
          <textarea
            id="billing-address"
            name="address"
            defaultValue={profile?.address ?? ''}
            maxLength={500}
            rows={4}
            required
            disabled={busy}
          />
        </div>
        <button type="submit" className="button-primary" disabled={busy}>
          {busy ? 'Saving...' : 'Save billing details'}
        </button>
        <button type="button" className="button-secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        {message && (
          <p role="alert" className="form-error">
            {message}
          </p>
        )}
      </form>
    </DialogShell>
  );
}

export function MtnTopUpForm({ organizationId }: { readonly organizationId: string }) {
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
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

    setBusy(true);
    setMessage('');
    setResult(null);

    try {
      // The idempotency key is persisted inside submitMtnTopUp and reused on
      // retry; a fresh key per attempt could double-charge the customer.
      const data = await submitMtnTopUp(organizationId, amount, phoneNumber, sessionStorage);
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

  async function refreshStatus(): Promise<void> {
    if (!result || refreshing) return;
    setRefreshing(true);
    setMessage('');
    try {
      const status = await fetchMtnTopUpStatus(organizationId, result.intentId);
      setResult((current) => (current ? { ...current, status: status.status } : current));
    } catch (error) {
      setMessage(messageFor(error));
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <form onSubmit={submit} className="form-stack">
      <p className="field-hint">
        Request an MTN Mobile Money payment to fund this wallet. You will confirm the payment on
        your phone. Sandbox transactions do not move real money.
      </p>
      <div className="field">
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
      </div>
      <div className="field">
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
      </div>
      <button type="submit" className="button-primary" disabled={busy}>
        {busy ? 'Requesting payment...' : 'Pay with MTN Mobile Money'}
      </button>
      {message && (
        <p role="alert" className="notice notice-error">
          {message}
        </p>
      )}
      {result && (
        <div role="status" className="notice">
          <p>
            Payment intent {result.intentId} is <strong>{result.status}</strong>.
          </p>
          <p>
            Provider reference: <code>{result.referenceId}</code>
          </p>
          <p>
            Complete the MTN Mobile Money prompt on your phone. Wallet credit happens only after
            independent provider confirmation.
          </p>
          <button type="button" className="button-secondary button-small" onClick={() => void refreshStatus()}>
            {refreshing ? 'Checking status…' : 'Refresh payment status'}
          </button>
        </div>
      )}
    </form>
  );
}

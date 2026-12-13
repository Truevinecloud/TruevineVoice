import { describe, expect, it } from 'vitest';
import {
  parseMinorUnitAmount,
  toDateTimeLocal,
  validateTariffDraft,
  type TariffDraftInput,
} from './tariff-draft';

const valid: TariffDraftInput = {
  name: 'Standard UGX',
  currency: 'UGX',
  ratePerSecondMinor: '100',
  customerChargeMinor: '0',
  effectiveFrom: '2026-01-01T00:00',
  effectiveUntil: '',
  provider: '',
};

describe('tariff draft minor-unit conversion', () => {
  it('sends the entered minor units unchanged (never multiplied or floated)', () => {
    // Regression: the form used `Math.round(Number(rate) * 100)`, storing
    // 100x the rate the operator entered.
    expect(parseMinorUnitAmount('100')).toBe('100');
    expect(parseMinorUnitAmount(' 007 ')).toBe('7');
    expect(parseMinorUnitAmount('9007199254740993')).toBe('9007199254740993');
    const result = validateTariffDraft(valid);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.ratePerSecondMinor).toBe('100');
      expect(result.value.customerChargeMinor).toBe('0');
      expect(result.value.provider).toBe('generic');
      expect(result.value.effectiveUntil).toBeNull();
    }
  });

  it.each(['', '1.5', '-1', '1e3', 'abc', '9223372036854775808'])(
    'rejects non-integer rate %j',
    (rate) => {
      expect(parseMinorUnitAmount(rate)).toBeNull();
    },
  );

  it('requires a rate instead of silently creating a zero-rate tariff', () => {
    const result = validateTariffDraft({ ...valid, ratePerSecondMinor: '' });
    expect(result).toEqual({ ok: false, error: 'Rate per second is required.' });
  });

  it('defaults an empty customer charge to zero minor units', () => {
    const result = validateTariffDraft({ ...valid, customerChargeMinor: '' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.customerChargeMinor).toBe('0');
  });

  it('normalizes currency and rejects codes the database cannot store', () => {
    const lower = validateTariffDraft({ ...valid, currency: 'ugx' });
    expect(lower.ok).toBe(true);
    if (lower.ok) expect(lower.value.currency).toBe('UGX');
    expect(validateTariffDraft({ ...valid, currency: 'UG' }).ok).toBe(false);
    expect(validateTariffDraft({ ...valid, currency: 'UGXX' }).ok).toBe(false);
  });

  it('rejects an effective window that ends before it starts', () => {
    const result = validateTariffDraft({
      ...valid,
      effectiveFrom: '2026-06-01T00:00',
      effectiveUntil: '2026-01-01T00:00',
    });
    expect(result).toEqual({
      ok: false,
      error: 'Effective until must be after effective from.',
    });
  });

  it('enforces the stored field lengths for name and provider', () => {
    expect(validateTariffDraft({ ...valid, name: 'x'.repeat(121) }).ok).toBe(false);
    expect(validateTariffDraft({ ...valid, provider: 'p'.repeat(33) }).ok).toBe(false);
  });
});

describe('toDateTimeLocal', () => {
  it('formats an API timestamp for the datetime-local input without changing the instant', () => {
    const iso = '2026-06-01T12:34:56.000Z';
    const local = toDateTimeLocal(iso);

    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    // The input has minute precision; the instant it represents is unchanged.
    expect(new Date(local).getTime()).toBe(new Date('2026-06-01T12:34:00.000Z').getTime());
  });

  it('returns an empty value for an unparseable timestamp', () => {
    expect(toDateTimeLocal('not-a-date')).toBe('');
  });
});

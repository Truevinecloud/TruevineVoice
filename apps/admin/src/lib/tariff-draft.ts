/**
 * Validation and normalization for the tariff creation draft.
 *
 * Rates cross the API as integer minor-unit strings (`ratePerSecondMinor`),
 * exactly as the billing API accepts them — UGX has no sub-unit in this
 * system, so the value the operator types in minor units is the value sent.
 * The previous form multiplied a floating-point `Number` by 100, silently
 * storing one hundred times the entered rate.
 */

const MAX_MINOR = 9223372036854775807n;

export interface TariffDraftInput {
  readonly name: string;
  readonly currency: string;
  readonly ratePerSecondMinor: string;
  readonly customerChargeMinor: string;
  readonly effectiveFrom: string;
  readonly effectiveUntil: string;
  readonly provider: string;
}

export interface TariffDraftValue {
  readonly name: string;
  readonly currency: string;
  readonly ratePerSecondMinor: string;
  readonly customerChargeMinor: string;
  readonly effectiveFrom: string;
  readonly effectiveUntil: string | null;
  readonly provider: string;
}

export type TariffDraftValidation =
  | { readonly ok: true; readonly value: TariffDraftValue }
  | { readonly ok: false; readonly error: string };

/**
 * Parses a whole minor-unit amount without floating point. Returns the
 * canonical integer string, or `null` for decimals, signs, exponent form,
 * empty input, or amounts beyond the supported bigint limit.
 */
export function parseMinorUnitAmount(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) return null;
  const value = BigInt(trimmed);
  if (value > MAX_MINOR) return null;
  return value.toString();
}

function isValidDateTime(value: string): boolean {
  return !Number.isNaN(new Date(value).getTime());
}

/**
 * Formats an API timestamp for a `datetime-local` input.
 *
 * The API returns UTC ISO strings; the input expects local wall-clock time in
 * `YYYY-MM-DDTHH:mm`. Returns `''` for an unparseable value so a bad row opens
 * an empty field rather than an invalid one.
 */
export function toDateTimeLocal(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** Mirrors the API/database constraints so bad drafts fail here, not as a 500. */
export function validateTariffDraft(input: TariffDraftInput): TariffDraftValidation {
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Tariff name is required.' };
  // VoiceTariff.name is VarChar(120).
  if (name.length > 120) return { ok: false, error: 'Tariff name must be at most 120 characters.' };

  const currency = input.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency))
    return { ok: false, error: 'Enter a three-letter currency code (for example UGX).' };

  if (!input.ratePerSecondMinor.trim()) return { ok: false, error: 'Rate per second is required.' };
  const ratePerSecondMinor = parseMinorUnitAmount(input.ratePerSecondMinor);
  if (ratePerSecondMinor === null)
    return {
      ok: false,
      error: 'Rate per second must be a whole number of minor units within the supported limit.',
    };

  const customerChargeMinor =
    input.customerChargeMinor.trim() === ''
      ? '0'
      : parseMinorUnitAmount(input.customerChargeMinor);
  if (customerChargeMinor === null)
    return {
      ok: false,
      error: 'Customer charge must be a whole number of minor units within the supported limit.',
    };

  const effectiveFrom = input.effectiveFrom.trim();
  if (!effectiveFrom) return { ok: false, error: 'Effective from date is required.' };
  if (!isValidDateTime(effectiveFrom))
    return { ok: false, error: 'Effective from must be a valid date and time.' };

  const effectiveUntilRaw = input.effectiveUntil.trim();
  let effectiveUntil: string | null = null;
  if (effectiveUntilRaw) {
    if (!isValidDateTime(effectiveUntilRaw))
      return { ok: false, error: 'Effective until must be a valid date and time.' };
    if (new Date(effectiveUntilRaw).getTime() <= new Date(effectiveFrom).getTime())
      return { ok: false, error: 'Effective until must be after effective from.' };
    effectiveUntil = effectiveUntilRaw;
  }

  const provider = input.provider.trim() || 'generic';
  // VoiceTariff.provider is VarChar(32).
  if (provider.length > 32) return { ok: false, error: 'Provider must be at most 32 characters.' };

  return {
    ok: true,
    value: {
      name,
      currency,
      ratePerSecondMinor,
      customerChargeMinor,
      effectiveFrom,
      effectiveUntil,
      provider,
    },
  };
}

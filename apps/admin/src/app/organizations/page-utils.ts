export type OnboardingForm = {
  organizationName: string;
  businessEmail: string;
  businessPhone: string;
  country: string;
  address: string;
  ownerEmail: string;
  ownerFirstName: string;
  ownerLastName: string;
  ownerPhone: string;
  billingName: string;
  billingEmail: string;
  billingAddress: string;
};

export type OnboardingStep = 1 | 2 | 3;
type OnboardingField = keyof OnboardingForm;
type TransitionAction = 'suspend' | 'reactivate' | 'archive' | 'restore';
type RestoreStatus = 'SUSPENDED' | 'PENDING_ACTIVATION';

export const emptyOnboardingForm: OnboardingForm = {
  organizationName: '',
  businessEmail: '',
  businessPhone: '',
  country: 'UG',
  address: '',
  ownerEmail: '',
  ownerFirstName: '',
  ownerLastName: '',
  ownerPhone: '',
  billingName: '',
  billingEmail: '',
  billingAddress: '',
};

const STEP_FIELDS: Record<OnboardingStep, readonly OnboardingField[]> = {
  1: ['organizationName', 'businessEmail', 'businessPhone', 'country', 'address'],
  2: ['ownerFirstName', 'ownerLastName', 'ownerEmail', 'ownerPhone'],
  3: ['billingName', 'billingEmail', 'billingAddress'],
};

export const REQUIRED_FIELDS = new Set<OnboardingField>([
  'organizationName',
  'businessEmail',
  'country',
  'ownerEmail',
  'billingName',
  'billingEmail',
  'billingAddress',
]);

const EMAIL_FIELDS = new Set<OnboardingField>(['businessEmail', 'ownerEmail', 'billingEmail']);

export const FIELD_LABELS: Record<OnboardingField, string> = {
  organizationName: 'Organization name',
  businessEmail: 'Business email',
  businessPhone: 'Business phone',
  country: 'Country',
  address: 'Business address',
  ownerEmail: 'Owner email',
  ownerFirstName: 'Owner first name',
  ownerLastName: 'Owner last name',
  ownerPhone: 'Owner phone',
  billingName: 'Billing name',
  billingEmail: 'Billing email',
  billingAddress: 'Billing address',
};

const STEP_TITLES: Record<OnboardingStep, string> = {
  1: 'Organization details',
  2: 'Organization owner',
  3: 'Billing profile',
};

export function validateOnboardingFields(
  form: OnboardingForm,
  fields: readonly OnboardingField[],
): Partial<Record<OnboardingField, string>> {
  const errors: Partial<Record<OnboardingField, string>> = {};
  for (const field of fields) {
    const value = form[field].trim();
    if (REQUIRED_FIELDS.has(field) && !value) {
      errors[field] = `${FIELD_LABELS[field]} is required.`;
      continue;
    }
    if (EMAIL_FIELDS.has(field) && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      errors[field] = 'Enter a valid email address.';
    }
    if (field === 'country' && value && !/^[A-Z]{2}$/.test(value)) {
      errors[field] = 'Use a two-letter country code.';
    }
  }
  return errors;
}

export { STEP_FIELDS, STEP_TITLES };
export type { OnboardingField, TransitionAction, RestoreStatus };

import { describe, expect, it } from 'vitest';

import { emptyOnboardingForm, validateOnboardingFields, type OnboardingForm } from './page-utils';

describe('organization onboarding form validation', () => {
  it('reports field-specific required and email errors', () => {
    const errors = validateOnboardingFields(
      {
        ...emptyOnboardingForm,
        businessEmail: 'not-an-email',
        country: 'UGA',
      },
      ['organizationName', 'businessEmail', 'country'],
    );

    expect(errors).toEqual({
      organizationName: 'Organization name is required.',
      businessEmail: 'Enter a valid email address.',
      country: 'Use a two-letter country code.',
    });
  });

  it('accepts a complete step without changing the submitted values', () => {
    const organizationStep: OnboardingForm = {
      ...emptyOnboardingForm,
      organizationName: 'Acacia Cooperative',
      businessEmail: 'business@example.test',
      businessPhone: '+256700000001',
      country: 'UG',
      address: 'Kampala',
    };

    expect(
      validateOnboardingFields(organizationStep, [
        'organizationName',
        'businessEmail',
        'businessPhone',
        'country',
        'address',
      ]),
    ).toEqual({});
    expect(organizationStep.businessEmail).toBe('business@example.test');
  });
});

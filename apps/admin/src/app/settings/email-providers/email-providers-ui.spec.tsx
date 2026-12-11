import { describe, expect, it } from 'vitest';

import {
  activationBlockedText,
  deliveryTone,
  describeFailure,
  providerTile,
  registrationBlockerText,
  statusLabel,
  statusTone,
} from './email-providers-ui';

describe('email provider status labels', () => {
  it('keeps saved, verified, sender-required, active and disabled distinct', () => {
    expect(statusLabel('NOT_CONFIGURED')).toBe('Not configured');
    expect(statusLabel('CONFIGURATION_SAVED')).toBe('Configuration saved');
    expect(statusLabel('CONNECTION_VERIFIED')).toBe('Connection verified');
    expect(statusLabel('SENDER_VERIFICATION_REQUIRED')).toBe('Sender verification required');
    expect(statusLabel('CONNECTION_FAILED')).toBe('Connection failed');
    expect(statusLabel('ACTIVE')).toBe('Active');
    expect(statusLabel('DISABLED')).toBe('Disabled');
  });

  it('explains each activation blocker without claiming a workaround', () => {
    expect(activationBlockedText('credentials_required')).toContain('Save credentials');
    expect(activationBlockedText('connection_verification_required')).toContain('Test the connection');
    expect(activationBlockedText('provider_disabled')).toContain('Enable this provider');
    expect(activationBlockedText(null)).toBeNull();
  });
});

describe('describeFailure', () => {
  it('maps statuses to operator-safe guidance', () => {
    expect(describeFailure(401)).toContain('session has expired');
    expect(describeFailure(403)).toContain('email-provider configuration access');
    expect(describeFailure(409)).toContain('configuration changed');
    expect(describeFailure(429)).toContain('Too many test emails');
    expect(describeFailure(503)).toContain('not configured on the server');
    expect(describeFailure(400)).toContain('rejected');
    expect(describeFailure(500)).toContain('did not complete');
  });
});

describe('registration blockers and tones', () => {
  it('explains every enable blocker in operator language', () => {
    expect(registrationBlockerText('deployment_gate_disabled')).toContain('PUBLIC_REGISTRATION_ENABLED');
    expect(registrationBlockerText('legal_documents_not_approved')).toContain('Terms of Service');
    expect(registrationBlockerText('email_not_ready')).toContain('test email');
    expect(registrationBlockerText('something_else')).toBe('This prerequisite is not met yet.');
  });

  it('gives each supported provider a distinct tile and unknown keys a fallback', () => {
    expect(providerTile('ZOHO_SMTP').initials).toBe('Zo');
    expect(providerTile('RESEND_HTTP').initials).toBe('Re');
    expect(providerTile('MICROSOFT365_GRAPH').initials).toBe('M365');
    expect(providerTile('UNKNOWN_KEY').initials).toBe('✉');
  });

  it('keeps active, verified, failed and disabled tones distinct', () => {
    const tones = new Set([
      statusTone('ACTIVE'),
      statusTone('CONNECTION_VERIFIED'),
      statusTone('CONNECTION_FAILED'),
      statusTone('DISABLED'),
      statusTone('NOT_CONFIGURED'),
    ]);
    expect(tones.size).toBe(5);
    expect(deliveryTone('ACCEPTED')).not.toBe(deliveryTone('FAILED'));
    expect(deliveryTone('FAILED')).not.toBe(deliveryTone('NOT_SENT'));
  });
});

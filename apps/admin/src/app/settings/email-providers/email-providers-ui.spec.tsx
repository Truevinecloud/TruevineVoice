import { describe, expect, it } from 'vitest';

import {
  activationBlockedText,
  describeFailure,
  statusLabel,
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

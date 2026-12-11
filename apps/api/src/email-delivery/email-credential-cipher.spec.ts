import { describe, expect, it } from 'vitest';

import {
  AesEmailCredentialCipher,
  EmailCredentialCipherUnavailableError,
  EmailCredentialDecryptionError,
} from './email-credential-cipher.js';

const KEY = Buffer.alloc(32, 7).toString('base64');
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');

describe('AesEmailCredentialCipher', () => {
  it('round-trips a credential set without storing the plaintext', () => {
    const cipher = new AesEmailCredentialCipher(KEY);
    const envelope = cipher.encrypt('CUSTOM_SMTP', 'PRODUCTION', { password: 'super-secret-pw' });

    expect(envelope).not.toContain('super-secret-pw');
    expect(cipher.available).toBe(true);
    expect(cipher.decrypt('CUSTOM_SMTP', 'PRODUCTION', envelope)).toEqual({ password: 'super-secret-pw' });
  });

  it('binds ciphertext to provider key and environment via authenticated data', () => {
    const cipher = new AesEmailCredentialCipher(KEY);
    const envelope = cipher.encrypt('RESEND_HTTP', 'TEST', { apiKey: 're_secret' });

    expect(() => cipher.decrypt('CUSTOM_HTTP', 'TEST', envelope)).toThrow(EmailCredentialDecryptionError);
    expect(() => cipher.decrypt('RESEND_HTTP', 'PRODUCTION', envelope)).toThrow(EmailCredentialDecryptionError);
  });

  it('fails closed with the wrong key and on tampered envelopes', () => {
    const cipher = new AesEmailCredentialCipher(KEY);
    const envelope = cipher.encrypt('CUSTOM_SMTP', 'TEST', { password: 'pw' });
    const other = new AesEmailCredentialCipher(OTHER_KEY);

    expect(() => other.decrypt('CUSTOM_SMTP', 'TEST', envelope)).toThrow(EmailCredentialDecryptionError);
    expect(() => cipher.decrypt('CUSTOM_SMTP', 'TEST', `${envelope}x`)).toThrow(EmailCredentialDecryptionError);
    expect(() => cipher.decrypt('CUSTOM_SMTP', 'TEST', 'not-an-envelope')).toThrow(EmailCredentialDecryptionError);
  });

  it('reports unavailable and refuses to encrypt with no key configured', () => {
    const cipher = new AesEmailCredentialCipher(null);

    expect(cipher.available).toBe(false);
    expect(() => cipher.encrypt('CUSTOM_SMTP', 'TEST', { password: 'pw' })).toThrow(
      EmailCredentialCipherUnavailableError,
    );
    expect(() => cipher.decrypt('CUSTOM_SMTP', 'TEST', 'v1.a.b.c')).toThrow(
      EmailCredentialCipherUnavailableError,
    );
  });

  it('produces a fresh envelope for the same plaintext (random IV)', () => {
    const cipher = new AesEmailCredentialCipher(KEY);
    const first = cipher.encrypt('CUSTOM_SMTP', 'TEST', { password: 'pw' });
    const second = cipher.encrypt('CUSTOM_SMTP', 'TEST', { password: 'pw' });
    expect(first).not.toBe(second);
  });
});

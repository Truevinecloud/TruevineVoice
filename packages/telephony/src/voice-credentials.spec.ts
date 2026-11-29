import { describe, expect, it } from 'vitest';

import {
  canDecryptVoiceCredential,
  decryptVoiceCredential,
  encryptVoiceCredential,
  isProviderVoiceNumber,
  isVoiceEnvironment,
  voiceKey,
  voiceKeyFromEnv,
} from './voice-credentials.js';

const KEY_A = Buffer.alloc(32, 7);
const KEY_B = Buffer.alloc(32, 9);
const SECRET = 'synthetic-api-key-DO-NOT-LOG-9f3c';

describe('shared voice credentials', () => {
  it('round-trips a credential without exposing it in the envelope', () => {
    const envelope = encryptVoiceCredential(KEY_A, 'SANDBOX', SECRET);

    expect(envelope.split('.')).toHaveLength(4);
    expect(envelope.startsWith('v1.')).toBe(true);
    expect(envelope).not.toContain(SECRET);
    expect(decryptVoiceCredential(KEY_A, 'SANDBOX', envelope)).toBe(SECRET);
  });

  it('authenticates the envelope so tampering and malformed values fail', () => {
    const envelope = encryptVoiceCredential(KEY_A, 'SANDBOX', SECRET);
    const [version, iv, tag] = envelope.split('.');
    const tampered = `${version}.${iv}.${tag}.${Buffer.from('tampered').toString('base64url')}`;

    expect(() => decryptVoiceCredential(KEY_A, 'SANDBOX', tampered)).toThrow();
    expect(() => decryptVoiceCredential(KEY_A, 'SANDBOX', 'v1.only.two')).toThrow();
    expect(() => decryptVoiceCredential(KEY_A, 'SANDBOX', 'v2.aa.bb.cc')).toThrow(
      'Invalid voice credential envelope.',
    );
    expect(canDecryptVoiceCredential(KEY_A, 'SANDBOX', tampered)).toBe(false);
  });

  it('binds ciphertext to the selected environment AAD', () => {
    const sandbox = encryptVoiceCredential(KEY_A, 'SANDBOX', SECRET);
    const production = encryptVoiceCredential(KEY_A, 'PRODUCTION', SECRET);

    expect(() => decryptVoiceCredential(KEY_A, 'PRODUCTION', sandbox)).toThrow();
    expect(() => decryptVoiceCredential(KEY_A, 'SANDBOX', production)).toThrow();
    expect(canDecryptVoiceCredential(KEY_A, 'PRODUCTION', sandbox)).toBe(false);
    expect(canDecryptVoiceCredential(KEY_A, 'SANDBOX', production)).toBe(false);
  });

  it('fails authentication under a different key', () => {
    const envelope = encryptVoiceCredential(KEY_A, 'SANDBOX', SECRET);

    expect(() => decryptVoiceCredential(KEY_B, 'SANDBOX', envelope)).toThrow();
    expect(canDecryptVoiceCredential(KEY_B, 'SANDBOX', envelope)).toBe(false);
  });

  it('validates the base64 32-byte key without a hidden fallback', () => {
    const valid = KEY_A.toString('base64');

    expect(voiceKey(valid)).toEqual(KEY_A);
    expect(voiceKey(undefined)).toBeUndefined();
    expect(() => voiceKey('not-a-key')).toThrow(
      'VOICE_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key.',
    );
    expect(voiceKeyFromEnv(valid)).toEqual(KEY_A);
    expect(voiceKeyFromEnv('')).toBeNull();
    expect(voiceKeyFromEnv('not-a-key')).toBeNull();
  });

  it('accepts only exact E.164 voice numbers and exact environments', () => {
    expect(isProviderVoiceNumber('+256700000000')).toBe(true);
    expect(isProviderVoiceNumber('+12025550123')).toBe(true);
    expect(isProviderVoiceNumber('256700000000')).toBe(false);
    expect(isProviderVoiceNumber('+01234567')).toBe(false);
    expect(isProviderVoiceNumber('+2567000')).toBe(false);
    expect(isProviderVoiceNumber('not a number')).toBe(false);
    expect(isProviderVoiceNumber(undefined)).toBe(false);

    expect(isVoiceEnvironment('SANDBOX')).toBe(true);
    expect(isVoiceEnvironment('PRODUCTION')).toBe(true);
    expect(isVoiceEnvironment('sandbox')).toBe(false);
    expect(isVoiceEnvironment(undefined)).toBe(false);
  });
});

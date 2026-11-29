/**
 * Shared provider-credential primitives for the platform configuration store
 * and the runtime dispatch reader.
 *
 * This module is deliberately framework-agnostic: it performs no I/O, imports
 * no provider SDK and never reads process environment variables on its own.
 * Callers inject the key and the environment. Provider field names and secret
 * values never cross this boundary in logs or error messages.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Injection token shared by the API configuration writer and worker reader. */
export const VOICE_CREDENTIAL_KEY = Symbol('VOICE_CREDENTIAL_KEY');

export const VOICE_ENVIRONMENTS = ['SANDBOX', 'PRODUCTION'] as const;
export type VoiceEnvironment = (typeof VOICE_ENVIRONMENTS)[number];

const ENVELOPE_VERSION = 'v1';
const E164 = /^\+[1-9][0-9]{7,14}$/;

export function isVoiceEnvironment(value: unknown): value is VoiceEnvironment {
  return value === 'SANDBOX' || value === 'PRODUCTION';
}

export function isProviderVoiceNumber(value: unknown): value is string {
  return typeof value === 'string' && E164.test(value);
}

/** Parse a base64-encoded 32-byte key without providing a hidden fallback. */
export function voiceKey(value: string | undefined): Buffer | undefined {
  if (!value) return undefined;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    throw new Error('VOICE_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return Buffer.from(value, 'base64');
}

/**
 * Optional start-up resolution. A missing or malformed key leaves provider
 * configuration unavailable; it never aborts an otherwise healthy boot.
 */
export function voiceKeyFromEnv(value: string | undefined): Buffer | null {
  try {
    return voiceKey(value) ?? null;
  } catch {
    return null;
  }
}

function aad(environment: VoiceEnvironment): Buffer {
  // The environment is part of the authenticated data, so a sandbox envelope
  // cannot be decrypted as production and vice versa.
  return Buffer.from(`africas-talking:voice:v1:${environment}`);
}

export function encryptVoiceCredential(
  key: Buffer,
  environment: VoiceEnvironment,
  value: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(environment));
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [
    ENVELOPE_VERSION,
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptVoiceCredential(
  key: Buffer,
  environment: VoiceEnvironment,
  value: string,
): string {
  const [version, iv, tag, encrypted] = value.split('.');
  if (version !== ENVELOPE_VERSION || !iv || !tag || !encrypted) {
    throw new Error('Invalid voice credential envelope.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  decipher.setAAD(aad(environment));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** Non-throwing decryption check used by readiness and activation gates. */
export function canDecryptVoiceCredential(
  key: Buffer,
  environment: VoiceEnvironment,
  value: string,
): boolean {
  try {
    decryptVoiceCredential(key, environment, value);
    return true;
  } catch {
    return false;
  }
}

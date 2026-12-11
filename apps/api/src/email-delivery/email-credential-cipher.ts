/**
 * AES-256-GCM encryption for email-provider credentials.
 *
 * Mirrors the payment-provider cipher architecture (see
 * `payments/credential-cipher.ts`): a versioned envelope of
 * nonce.tag.ciphertext with authenticated data binding binds the envelope to
 * its provider key and environment, so a ciphertext copied to another
 * provider or environment fails authentication instead of decrypting. There
 * is no default key and no passphrase derivation; the key comes from
 * `EMAIL_PROVIDER_ENCRYPTION_KEY` or the existing
 * `PAYMENT_CREDENTIAL_ENCRYPTION_KEY` (see api.config) and is validated at
 * boot. Writes fail closed when no key is configured.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import type { EmailProviderEnvironment, EmailProviderKey } from './email-provider.contracts.js';

export interface EmailCredentialCipher {
  /** False when no key was configured; writes must fail rather than fall back. */
  readonly available: boolean;
  encrypt(
    providerKey: EmailProviderKey,
    environment: EmailProviderEnvironment,
    values: Readonly<Record<string, string>>,
  ): string;
  decrypt(
    providerKey: EmailProviderKey,
    environment: EmailProviderEnvironment,
    envelope: string,
  ): Readonly<Record<string, string>>;
}

/** The deployment has no encryption key, so credentials cannot be stored. */
export class EmailCredentialCipherUnavailableError extends Error {
  constructor() {
    super('Email-provider credential encryption is not configured.');
    this.name = 'EmailCredentialCipherUnavailableError';
  }
}

/**
 * Stored ciphertext could not be opened. Deliberately has no `cause`: a
 * crypto error can include operational details, and this message is the only
 * thing a caller may ever surface.
 */
export class EmailCredentialDecryptionError extends Error {
  constructor() {
    super('Stored email-provider credentials cannot be decrypted with the configured key.');
    this.name = 'EmailCredentialDecryptionError';
  }
}

const ENVELOPE_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

function additionalData(
  providerKey: EmailProviderKey,
  environment: EmailProviderEnvironment,
): Buffer {
  return Buffer.from(`${ENVELOPE_VERSION}|EMAIL|${providerKey}|${environment}`, 'utf8');
}

export class AesEmailCredentialCipher implements EmailCredentialCipher {
  readonly #key: Buffer | null;

  constructor(base64Key: string | null | undefined) {
    if (base64Key === null || base64Key === undefined || base64Key.trim().length === 0) {
      this.#key = null;
      return;
    }

    const key = Buffer.from(base64Key, 'base64');
    if (key.length !== KEY_BYTES) {
      // The message must not echo the value: it is key material.
      throw new Error('Email credential encryption key must decode to exactly 32 bytes.');
    }
    this.#key = key;
  }

  get available(): boolean {
    return this.#key !== null;
  }

  encrypt(
    providerKey: EmailProviderKey,
    environment: EmailProviderEnvironment,
    values: Readonly<Record<string, string>>,
  ): string {
    const key = this.#key;
    if (!key) throw new EmailCredentialCipherUnavailableError();

    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(additionalData(providerKey, environment));

    const plaintext = Buffer.from(JSON.stringify(values), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    return [
      ENVELOPE_VERSION,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  decrypt(
    providerKey: EmailProviderKey,
    environment: EmailProviderEnvironment,
    envelope: string,
  ): Readonly<Record<string, string>> {
    const key = this.#key;
    if (!key) throw new EmailCredentialCipherUnavailableError();

    try {
      const parts = envelope.split('.');
      if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
        throw new EmailCredentialDecryptionError();
      }

      const iv = Buffer.from(parts[1] ?? '', 'base64url');
      const tag = Buffer.from(parts[2] ?? '', 'base64url');
      const ciphertext = Buffer.from(parts[3] ?? '', 'base64url');
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
        throw new EmailCredentialDecryptionError();
      }

      const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
      decipher.setAAD(additionalData(providerKey, environment));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const parsed: unknown = JSON.parse(plaintext.toString('utf8'));

      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new EmailCredentialDecryptionError();
      }

      const result: Record<string, string> = {};
      for (const [name, value] of Object.entries(parsed)) {
        if (typeof value !== 'string') throw new EmailCredentialDecryptionError();
        result[name] = value;
      }
      return result;
    } catch (error) {
      if (error instanceof EmailCredentialDecryptionError) throw error;
      throw new EmailCredentialDecryptionError();
    }
  }
}

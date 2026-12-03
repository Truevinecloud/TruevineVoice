import type { CredentialCipher } from '../../src/payments/credential-cipher.js';
import type { PaymentProvider, PaymentProviderEnvironment } from '../../src/payments/payment-provider.contracts.js';

/**
 * In-memory fake for the payment credential cipher.
 *
 * Used by tests that need a CredentialCipher without performing real AES-GCM
 * encryption. Envelopes are bound to provider + environment so that opening a
 * ciphertext under the wrong provider or environment fails.
 */
export class FakeCipher implements CredentialCipher {
  available = true;
  private readonly store = new Map<string, Record<string, string>>();

  encrypt(
    provider: PaymentProvider,
    environment: PaymentProviderEnvironment,
    values: Readonly<Record<string, string>>,
  ): string {
    const key = `${provider}:${environment}`;
    this.store.set(key, { ...values });
    return JSON.stringify({ provider, environment, values });
  }

  decrypt(
    provider: PaymentProvider,
    environment: PaymentProviderEnvironment,
    _envelope: string,
  ): Readonly<Record<string, string>> {
    const key = `${provider}:${environment}`;
    const stored = this.store.get(key);
    if (!stored) {
      throw new Error('Payment-provider credential ciphertext cannot be opened.');
    }
    return { ...stored };
  }
}

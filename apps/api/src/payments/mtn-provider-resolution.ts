import type { PaymentProviderEnvironment } from './payment-provider.contracts.js';
import type {
  PaymentProviderConfigurationRecord,
  PaymentProviderStore,
} from './payment-providers.store.js';

export interface ActiveMtnConfiguration {
  readonly environment: PaymentProviderEnvironment;
  readonly configuration: PaymentProviderConfigurationRecord;
}

/**
 * Resolve the single active MTN environment from durable configuration.
 *
 * The database currently enforces one active environment per provider. Reading
 * both rows keeps the execution path independent from the order in which the
 * environments are displayed and makes a corrupted/partially migrated store
 * fail closed rather than silently falling back to another environment.
 */
export async function findActiveMtnConfiguration(
  store: PaymentProviderStore,
): Promise<ActiveMtnConfiguration | null> {
  const rows = await Promise.all(
    (['SANDBOX', 'PRODUCTION'] as const).map((environment) =>
      store.find('MTN_MOMO', environment),
    ),
  );
  const active = rows
    .map((configuration, index) => ({
      environment: (['SANDBOX', 'PRODUCTION'] as const)[index]!,
      configuration,
    }))
    .filter(
      (
        entry,
      ): entry is {
        readonly environment: PaymentProviderEnvironment;
        readonly configuration: PaymentProviderConfigurationRecord;
      } => entry.configuration?.active === true,
    );
  if (active.length !== 1) return null;
  return active[0]!;
}

export function hasUsableMtnCredentials(
  configuration: PaymentProviderConfigurationRecord | undefined,
): configuration is PaymentProviderConfigurationRecord & {
  readonly credentialsCiphertext: string;
} {
  return (
    configuration !== undefined &&
    configuration.active &&
    configuration.credentialsCiphertext !== null &&
    configuration.credentialsCiphertext.length > 0 &&
    configuration.credentialFields.length > 0
  );
}

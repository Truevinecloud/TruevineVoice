/**
 * Injection tokens for the campaigns feature.
 *
 * Symbols, like `apps/api/src/tokens.ts`, so neither the generated Prisma
 * client nor the concrete store implementation leak into Nest's metadata. Unit
 * tests inject fakes through these same tokens, which is why the fast suite
 * never needs a database.
 */

/** {@link CampaignStore} implementation. */
export const CAMPAIGN_STORE = Symbol('CAMPAIGN_STORE');

/** {@link CampaignActivationStore} implementation. */
export const CAMPAIGN_ACTIVATION_STORE = Symbol('CAMPAIGN_ACTIVATION_STORE');

/** BullMQ campaign-execution queue producer wired into the API. */
export const CAMPAIGN_EXECUTION_QUEUE_CLIENT = Symbol('CAMPAIGN_EXECUTION_QUEUE_CLIENT');

/** Resolves server-side pricing for an activation attempt. Returns null when no
 * approved tariff exists, in which case activation must fail closed. */
export const PRICING_RESOLVER = Symbol('PRICING_RESOLVER');

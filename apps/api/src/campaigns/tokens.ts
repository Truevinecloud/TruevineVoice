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

/** Campaign activation store for persistence of execution records. */
export const CAMPAIGN_ACTIVATION_STORE = Symbol('CAMPAIGN_ACTIVATION_STORE');

/** BullMQ queue client for campaign execution jobs. */
export const CAMPAIGN_EXECUTION_QUEUE_CLIENT = Symbol('CAMPAIGN_EXECUTION_QUEUE_CLIENT');

/** Campaign settlement processor for wallet settlement. */
export const CAMPAIGN_SETTLEMENT = Symbol('CAMPAIGN_SETTLEMENT');

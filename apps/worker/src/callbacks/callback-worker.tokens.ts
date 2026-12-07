/** Injection tokens and narrow contracts for callback receipt processing. */

export const VOICE_CALLBACK_DATABASE_CLIENT = Symbol('VOICE_CALLBACK_DATABASE_CLIENT');
export const CALLBACK_SETTLEMENT = Symbol('CALLBACK_SETTLEMENT');
export const CALLBACK_RECEIPTS = Symbol('CALLBACK_RECEIPTS');
export const CALLBACK_JOB_RUNNER = Symbol('CALLBACK_JOB_RUNNER');

/** The only callback-receipt operations the worker lifecycle needs. */
export interface CallbackReceiptSource {
  due(): Promise<string[]>;
  process(receiptId: string): Promise<void>;
  processReconciliations?(): Promise<number>;
}

/** The only BullMQ operations the worker lifecycle needs. */
export interface CallbackJobRunner {
  enqueue(receiptIds: readonly string[]): Promise<void>;
  close(): Promise<void>;
}

export type PaymentIntentStatus = 'PENDING' | 'INITIATED' | 'VERIFYING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'RECONCILIATION_REQUIRED';

export type PaymentIntentRecord = {
  id: string;
  organizationId: string;
  purpose: string;
  amountMinor: bigint;
  currency: string;
  status: PaymentIntentStatus;
  idempotencyKey: string;
  provider: string | null;
  environment: string | null;
  providerReference: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type CreatePaymentIntentInput = {
  organizationId: string;
  actorUserId: string;
  purpose: string;
  amountMinor: bigint;
  currency: string;
  idempotencyKey: string;
};

export type PaymentAttemptStatus =
  | 'INITIATING'
  | 'INITIATED'
  | 'AUTH_FAILED'
  | 'PROVIDER_REQUEST_FAILED'
  | 'RECONCILIATION_IN_PROGRESS'
  | 'RECONCILIATION_ATTEMPT'
  | 'RECONCILIATION_EXHAUSTED'
  | 'SUCCEEDED'
  | 'FAILED';

export type ProviderObservationInput = {
  readonly organizationId: string;
  readonly paymentIntentId: string;
  readonly provider: string;
  readonly environment: string;
  readonly providerEventId: string;
  readonly status: string;
  readonly nextIntentStatus: PaymentIntentStatus;
  readonly payloadRedacted: Record<string, string>;
  readonly requestFingerprint: string;
  readonly attemptNo?: number;
};

export type VerifiedSettlementInput = {
  readonly organizationId: string;
  readonly paymentIntentId: string;
  readonly provider: string;
  readonly environment: string;
  readonly providerEventId: string;
  readonly providerReference: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly payloadRedacted: Record<string, string>;
  readonly requestFingerprint: string;
  readonly attemptNo?: number;
  readonly reference?: string;
};

export type VerifiedSettlementResult = {
  readonly outcome: 'CREDITED' | 'ALREADY_RECONCILED';
  readonly intent: PaymentIntentRecord;
  readonly walletEntryId: string;
};

export type ReconciliationClaimInput = {
  readonly organizationId: string;
  readonly paymentIntentId: string;
  readonly provider: string;
  readonly environment: string;
  readonly providerReference: string | null;
  readonly requestFingerprint: string;
  readonly maxAttempts: number;
};

export type ReconciliationClaimResult = {
  readonly claimed: boolean;
  readonly attemptNo: number | null;
};

export interface PaymentIntentStore {
  createPending(input: CreatePaymentIntentInput): Promise<PaymentIntentRecord>;
  findById(organizationId: string, id: string): Promise<PaymentIntentRecord | null>;
  findByIdempotencyKey(organizationId: string, idempotencyKey: string): Promise<PaymentIntentRecord | null>;
  findByIdempotencyKeyGlobal(idempotencyKey: string): Promise<PaymentIntentRecord | null>;
  findByProviderReference(providerReference: string): Promise<PaymentIntentRecord | null>;
  updateStatus(organizationId: string, id: string, status: PaymentIntentStatus): Promise<PaymentIntentRecord>;
  updateProviderReference(organizationId: string, id: string, provider: string, environment: string, providerReference: string): Promise<PaymentIntentRecord>;
  ensureProviderReference?(
    organizationId: string,
    id: string,
    provider: string,
    environment: string,
    providerReference: string,
  ): Promise<{ readonly intent: PaymentIntentRecord; readonly created: boolean }>;
  creditWallet(amountMinor: bigint, currency: string, reference: string, paymentIntentId: string, organizationId: string): Promise<PaymentIntentRecord>;
  /**
   * The optional methods are implemented by the PostgreSQL store. Keeping
   * them optional preserves the small in-memory fakes used by unit tests while
   * making the production settlement path explicit and atomic.
   */
  recordAttempt?(input: {
    readonly organizationId: string;
    readonly paymentIntentId: string;
    readonly provider: string;
    readonly environment: string;
    readonly providerReference: string | null;
    readonly status: PaymentAttemptStatus;
    readonly requestFingerprint: string;
  }): Promise<number>;
  findAttemptFingerprint?(
    organizationId: string,
    paymentIntentId: string,
  ): Promise<string | null>;
  recordProviderObservation?(input: ProviderObservationInput): Promise<PaymentIntentRecord>;
  settleVerified?(input: VerifiedSettlementInput): Promise<VerifiedSettlementResult>;
  claimReconciliationAttempt?(
    input: ReconciliationClaimInput,
  ): Promise<ReconciliationClaimResult>;
  completeReconciliationAttempt?(
    organizationId: string,
    paymentIntentId: string,
    attemptNo: number,
    status: PaymentAttemptStatus,
  ): Promise<void>;
}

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

export interface PaymentIntentStore {
  createPending(input: CreatePaymentIntentInput): Promise<PaymentIntentRecord>;
  findById(organizationId: string, id: string): Promise<PaymentIntentRecord | null>;
  findByIdempotencyKey(organizationId: string, idempotencyKey: string): Promise<PaymentIntentRecord | null>;
  findByIdempotencyKeyGlobal(idempotencyKey: string): Promise<PaymentIntentRecord | null>;
  findByProviderReference(providerReference: string): Promise<PaymentIntentRecord | null>;
  updateStatus(organizationId: string, id: string, status: PaymentIntentStatus): Promise<PaymentIntentRecord>;
  updateProviderReference(organizationId: string, id: string, provider: string, environment: string, providerReference: string): Promise<PaymentIntentRecord>;
  creditWallet(amountMinor: bigint, currency: string, reference: string, paymentIntentId: string, organizationId: string): Promise<PaymentIntentRecord>;
  creditWallet(amountMinor: bigint, currency: string, reference: string, paymentIntentId: string, organizationId: string): Promise<PaymentIntentRecord>;
}

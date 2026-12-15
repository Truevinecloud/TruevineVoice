export interface BillingAdminWalletBalance {
  readonly currency: string;
  readonly amountMinor: bigint;
  readonly availableMinor?: bigint;
  readonly reservedMinor?: bigint;
  readonly entryCount: number;
  readonly lastEntryAt: Date | null;
}

export interface BillingAdminTopUpSummary {
  readonly currency: string;
  readonly requestCount: number;
  readonly totalRequestedMinor: bigint;
  readonly lastRequestedAt: Date | null;
}

export interface BillingAdminOrganizationSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  readonly createdAt: Date;
  readonly memberCount: number;
  readonly campaignCount: number;
  readonly billingProfilePresent: boolean;
  readonly walletBalances: readonly BillingAdminWalletBalance[];
  readonly topUpRequests: readonly BillingAdminTopUpSummary[];
}

export interface BillingAdminWalletEntry {
  readonly id: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly reference: string;
  readonly description: string;
  readonly createdAt: Date;
}
export interface BillingAdminWalletEntryFilters {
  readonly type?: 'CREDIT' | 'DEBIT' | 'REFUND' | 'ADJUSTMENT';
  readonly from?: Date;
  readonly to?: Date;
}

export interface BillingAdminTopUpRequest {
  readonly id: string;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly organizationSlug: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly createdById: string;
  readonly createdAt: Date;
  readonly paymentIntentId?: string;
  readonly paymentStatus?: string;
  readonly provider?: string | null;
  readonly environment?: string | null;
  readonly providerReference?: string | null;
}

export interface BillingAdminPaymentReconciliation {
  readonly paymentIntentId: string;
  readonly organizationId: string;
  readonly organizationName: string;
  readonly organizationSlug: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly status: string;
  readonly provider: string | null;
  readonly environment: string | null;
  readonly providerReference: string | null;
  readonly updatedAt: Date;
}

export interface BillingAdminOverview {
  readonly organizationCount: number;
  readonly walletTotals: readonly BillingAdminWalletBalance[];
  readonly topUpRequests: readonly BillingAdminTopUpSummary[];
}

export interface BillingAdminNegativeWallet {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly currency: string;
  readonly amountMinor: bigint;
}

export interface BillingAdminOrganizationQuery {
  readonly organizationId?: string;
  readonly query?: string;
  readonly status?: 'ACTIVE' | 'SUSPENDED';
  readonly afterSlug?: string;
  readonly limit: number;
}

export interface BillingAdminWalletAdjustmentInput {
  readonly organizationId: string;
  readonly actorUserId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly reason: string;
  readonly idempotencyKey: string;
}

export interface BillingAdminWalletAdjustmentResult {
  readonly entry: BillingAdminWalletEntry;
  readonly created: boolean;
}
export interface BillingAdminStore {
  overview(): Promise<BillingAdminOverview>;
  negativeWallets(): Promise<readonly BillingAdminNegativeWallet[]>;
  listOrganizations(input: BillingAdminOrganizationQuery): Promise<readonly BillingAdminOrganizationSummary[]>;
  findOrganization(id: string): Promise<BillingAdminOrganizationSummary | undefined>;
  walletEntries(
    organizationId: string,
    cursor: string | undefined,
    limit: number,
    filters?: BillingAdminWalletEntryFilters,
  ): Promise<readonly BillingAdminWalletEntry[]>;
  walletEntry(organizationId: string, entryId: string): Promise<BillingAdminWalletEntry | undefined>;
  topUpRequests(input: {
    organizationId?: string;
    cursor?: string;
    limit: number;
  }): Promise<readonly BillingAdminTopUpRequest[]>;
  readonly paymentReconciliation?: () => Promise<readonly BillingAdminPaymentReconciliation[]>;
  adjustWallet(input: BillingAdminWalletAdjustmentInput): Promise<BillingAdminWalletAdjustmentResult>;
}

-- Immutable pricing snapshot for campaign executions.
-- Existing rows keep NULL snapshot columns; settlement fails closed when the
-- snapshot is missing. No financial values are backfilled.

ALTER TABLE campaign_executions
  ADD COLUMN tariff_id uuid,
  ADD COLUMN tariff_currency varchar(3),
  ADD COLUMN tariff_rate_per_second_minor bigint,
  ADD COLUMN tariff_fixed_charge_minor bigint,
  ADD COLUMN billing_increment_seconds integer,
  ADD COLUMN rounding_mode varchar(16),
  ADD COLUMN tariff_provider varchar(32);

ALTER TABLE campaign_executions
  ADD CONSTRAINT campaign_executions_tariff_currency_check
    CHECK (tariff_currency IS NULL OR tariff_currency ~ '^[A-Z]{3}$'),
  ADD CONSTRAINT campaign_executions_tariff_rate_check
    CHECK (tariff_rate_per_second_minor IS NULL OR tariff_rate_per_second_minor > 0),
  ADD CONSTRAINT campaign_executions_tariff_fixed_check
    CHECK (tariff_fixed_charge_minor IS NULL OR tariff_fixed_charge_minor >= 0),
  ADD CONSTRAINT campaign_executions_billing_increment_check
    CHECK (billing_increment_seconds IS NULL OR billing_increment_seconds > 0),
  ADD CONSTRAINT campaign_executions_rounding_mode_check
    CHECK (rounding_mode IS NULL OR rounding_mode = 'CEIL');

-- Provider-reported duration evidence (whole seconds) captured at callback receipt.
ALTER TABLE voice_callback_receipts
  ADD COLUMN provider_duration_seconds integer;

ALTER TABLE voice_callback_receipts
  ADD CONSTRAINT voice_callback_receipts_provider_duration_check
    CHECK (provider_duration_seconds IS NULL OR (provider_duration_seconds >= 0 AND provider_duration_seconds <= 86400));

-- Durable reconciliation record for completed callbacks that cannot be settled
-- automatically. Reservation remains HELD until verified settlement or audited
-- manual resolution.
CREATE TABLE voice_settlement_reconciliations (
  organization_id uuid NOT NULL,
  id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  source varchar(64) NOT NULL,
  session_id varchar(160) NOT NULL,
  receipt_event_key varchar(64) NOT NULL,
  requested_state "CallAttemptState" NOT NULL,
  reason_code varchar(64) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'PENDING',
  attempts integer NOT NULL DEFAULT 0,
  next_run_at timestamptz(3) NOT NULL DEFAULT now(),
  last_error varchar(200),
  provider_duration_seconds integer,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  resolved_at timestamptz(3),
  CONSTRAINT voice_settlement_reconciliations_pkey PRIMARY KEY (organization_id, id),
  CONSTRAINT voice_settlement_reconciliations_event_key UNIQUE (organization_id, receipt_event_key),
  CONSTRAINT voice_settlement_reconciliations_organization_fkey
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT voice_settlement_reconciliations_attempt_fkey
    FOREIGN KEY (organization_id, attempt_id) REFERENCES call_attempts(organization_id, id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT voice_settlement_reconciliations_status_check
    CHECK (status IN ('PENDING', 'RETRYING', 'EXHAUSTED', 'SETTLED')),
  CONSTRAINT voice_settlement_reconciliations_attempts_check
    CHECK (attempts >= 0),
  CONSTRAINT voice_settlement_reconciliations_provider_duration_check
    CHECK (provider_duration_seconds IS NULL OR (provider_duration_seconds >= 0 AND provider_duration_seconds <= 86400))
);

CREATE INDEX voice_settlement_reconciliations_due_idx
  ON voice_settlement_reconciliations (status, next_run_at, id);

CREATE INDEX voice_settlement_reconciliations_org_created_idx
  ON voice_settlement_reconciliations (organization_id, created_at, id);

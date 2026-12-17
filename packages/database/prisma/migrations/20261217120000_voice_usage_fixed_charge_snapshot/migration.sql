-- Preserve the fixed per-attempt component of the approved tariff in the
-- immutable usage quote and settlement event. Existing rows were created by
-- the rate-only contract, so zero is the only safe historical value.
-- Additive only: no existing financial row is updated or deleted.

ALTER TABLE "voice_usage_quotes"
  ADD COLUMN "fixed_charge_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "voice_usage_quotes"
  ADD CONSTRAINT "voice_usage_quotes_fixed_charge_check"
    CHECK ("fixed_charge_minor" >= 0);

ALTER TABLE "voice_usage_quotes"
  DROP CONSTRAINT "voice_usage_quotes_charge_formula";

ALTER TABLE "voice_usage_quotes"
  ADD CONSTRAINT "voice_usage_quotes_charge_formula"
    CHECK (
      "customer_charge_minor" =
      "fixed_charge_minor" + "rate_per_second_minor" * "billed_seconds"
    );

ALTER TABLE "voice_usage_events"
  ADD COLUMN "fixed_charge_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "voice_usage_events"
  ADD CONSTRAINT "voice_usage_events_fixed_charge_check"
    CHECK ("fixed_charge_minor" >= 0);

ALTER TABLE "voice_usage_events"
  DROP CONSTRAINT "voice_usage_events_charge_formula";

ALTER TABLE "voice_usage_events"
  ADD CONSTRAINT "voice_usage_events_charge_formula"
    CHECK (
      "customer_charge_minor" =
      "fixed_charge_minor" + "rate_per_second_minor" * "billed_seconds"
    );

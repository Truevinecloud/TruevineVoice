-- Additive, backward-compatible activation request identity.
--
-- Existing executions remain replayable but have no historical request key.
-- New activations persist the caller's key and the organization-scoped unique
-- index prevents one key from authorizing more than one execution.
ALTER TABLE "campaign_executions"
  ADD COLUMN "idempotency_key" VARCHAR(200);

CREATE UNIQUE INDEX "campaign_executions_organization_idempotency_key_key"
  ON "campaign_executions"("organization_id", "idempotency_key");

ALTER TABLE "campaign_executions"
  ADD CONSTRAINT "campaign_executions_idempotency_key_check"
  CHECK ("idempotency_key" IS NULL OR length(btrim("idempotency_key")) BETWEEN 1 AND 200);

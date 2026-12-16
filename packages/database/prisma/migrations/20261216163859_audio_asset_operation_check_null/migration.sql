-- Migration: 20261216163859_audio_asset_operation_check_null
-- Allow COMPLETED AudioAssetOperation rows to retain history after asset deletion.
--
-- The CHECK constraint audio_operation_completion_consistency required COMPLETED
-- operations to always reference a non-null asset_id. With ON DELETE SET NULL on
-- the audio_asset FK, deleting an asset would attempt to nullify asset_id on
-- COMPLETED operations, violating the CHECK constraint and causing DELETE to fail
-- with HTTP 500.
--
-- This migration relaxes the constraint: non-COMPLETED operations must still have
-- a null asset_id (they never produced an asset), but COMPLETED operations may
-- have a null asset_id if the referenced audio asset was deleted. The operation
-- record itself is preserved for idempotency, audit traceability and usage
-- reconciliation.

ALTER TABLE "audio_asset_operations"
  DROP CONSTRAINT "audio_operation_completion_consistency";

ALTER TABLE "audio_asset_operations"
  ADD CONSTRAINT "audio_operation_completion_consistency"
  CHECK ("state" = 'COMPLETED' OR "asset_id" IS NULL);

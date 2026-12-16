-- Migration: 20261216152925_audio_asset_delete_set_null
-- Allow audio asset deletion while preserving usage/operation accounting.
--
-- audio_asset_usage and audio_asset_operation rows reference audio_assets via
-- ON DELETE RESTRICT, which blocked every audio asset deletion because every
-- created asset has at least one usage row (creation event) and typically one
-- completed operation row. Clear only the asset reference on delete. The
-- historical usage and operation rows stay intact, preserving the append-only
-- accounting trail.

ALTER TABLE "audio_asset_operations"
  DROP CONSTRAINT "audio_asset_operations_asset_organization_id_asset_id_fkey";

ALTER TABLE "audio_asset_operations"
  ADD CONSTRAINT "audio_asset_operations_asset_organization_id_asset_id_fkey"
  FOREIGN KEY ("asset_organization_id", "asset_id")
  REFERENCES "audio_assets"("organization_id", "id")
  ON DELETE SET NULL ("asset_organization_id", "asset_id")
  ON UPDATE CASCADE;

ALTER TABLE "audio_asset_usage"
  ALTER COLUMN "asset_id" DROP NOT NULL;

ALTER TABLE "audio_asset_usage"
  DROP CONSTRAINT "audio_asset_usage_organization_id_asset_id_fkey";

ALTER TABLE "audio_asset_usage"
  ADD CONSTRAINT "audio_asset_usage_organization_id_asset_id_fkey"
  FOREIGN KEY ("organization_id", "asset_id")
  REFERENCES "audio_assets"("organization_id", "id")
  ON DELETE SET NULL ("asset_id")
  ON UPDATE CASCADE;

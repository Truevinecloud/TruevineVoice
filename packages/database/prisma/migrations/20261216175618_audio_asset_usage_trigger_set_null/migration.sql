-- Migration: 20261216175618_audio_asset_usage_trigger_set_null
-- Allow SET NULL cascade on audio_asset_usage.asset_id when an audio asset is deleted.
--
-- The trigger reject_audio_asset_usage_mutation() rejects all UPDATEs on
-- audio_asset_usage except when campaign_id goes from non-NULL to NULL with
-- every other column unchanged. This blocks the ON DELETE SET NULL FK cascade
-- from audio_assets to audio_asset_usage, causing DELETE audio-assets to fail
-- with HTTP 500 (P2034 / foreign key constraint violation on trigger).
--
-- This migration extends the trigger to also permit asset_id going from
-- non-NULL to NULL with every other column unchanged. Historical usage rows
-- are preserved; only the asset reference is cleared, matching the append-only
-- accounting model.

CREATE OR REPLACE FUNCTION reject_audio_asset_usage_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.action = 'CAMPAIGN_SELECTED' AND NEW.campaign_id IS NULL THEN
      RAISE EXCEPTION 'CAMPAIGN_SELECTED usage requires a campaign reference';
    END IF;
    RETURN NEW;
  END IF;

  -- Permit FK referential action: campaign_id goes from a real id to NULL and
  -- every other column is untouched.
  IF TG_OP = 'UPDATE'
     AND OLD.campaign_id IS NOT NULL
     AND NEW.campaign_id IS NULL
     AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.asset_id IS NOT DISTINCT FROM OLD.asset_id
     AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
     AND NEW.action IS NOT DISTINCT FROM OLD.action
     AND NEW.byte_size IS NOT DISTINCT FROM OLD.byte_size
     AND NEW.duration_ms IS NOT DISTINCT FROM OLD.duration_ms
     AND NEW.tts_character_count IS NOT DISTINCT FROM OLD.tts_character_count
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
  THEN
    RETURN NEW;
  END IF;

  -- Permit FK referential action: asset_id goes from a real id to NULL (asset
  -- deletion cascade) and every other column is untouched.
  IF TG_OP = 'UPDATE'
     AND OLD.asset_id IS NOT NULL
     AND NEW.asset_id IS NULL
     AND NEW.organization_id IS NOT DISTINCT FROM OLD.organization_id
     AND NEW.id IS NOT DISTINCT FROM OLD.id
     AND NEW.campaign_id IS NOT DISTINCT FROM OLD.campaign_id
     AND NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
     AND NEW.action IS NOT DISTINCT FROM OLD.action
     AND NEW.byte_size IS NOT DISTINCT FROM OLD.byte_size
     AND NEW.duration_ms IS NOT DISTINCT FROM OLD.duration_ms
     AND NEW.tts_character_count IS NOT DISTINCT FROM OLD.tts_character_count
     AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'audio_asset_usage is append-only: % is not permitted', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS audio_asset_usage_no_update_delete ON audio_asset_usage;
CREATE TRIGGER audio_asset_usage_no_update_delete
  BEFORE INSERT OR DELETE OR UPDATE ON audio_asset_usage
  FOR EACH ROW EXECUTE FUNCTION reject_audio_asset_usage_mutation();

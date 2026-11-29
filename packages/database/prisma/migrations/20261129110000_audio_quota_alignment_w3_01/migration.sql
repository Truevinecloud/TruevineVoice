-- Migration: 20261129110000_audio_quota_alignment_w3_01
-- Align the default per-file audio quota with the W3-01 10 MiB upload contract.
-- Expand-only: existing organizations with a smaller default can now use the
-- documented limit; explicit larger quotas and all other quota fields stay as
-- configured. No data is removed and no table or constraint is dropped.

ALTER TABLE organization_audio_quota
  ALTER COLUMN max_single_file_bytes SET DEFAULT 10485760;

UPDATE organization_audio_quota
SET max_single_file_bytes = 10485760, updated_at = NOW()
WHERE max_single_file_bytes < 10485760;

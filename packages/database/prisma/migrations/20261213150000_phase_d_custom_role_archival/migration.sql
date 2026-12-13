-- Phase D: additive custom-role archival.
--
-- Existing roles remain active because both new columns are nullable. No role,
-- permission or assignment row is rewritten. Archival is a logical state:
-- assignments must be removed by an authorized administrator before the
-- application can set archived_at, and restoration never recreates assignments.
--
-- Rollback (only before archival data exists): drop the index, foreign key and
-- columns. Once archival events exist, rollback requires an approved contract
-- for preserving those audit facts and must not be performed ad hoc.

ALTER TABLE "custom_roles"
  ADD COLUMN "archived_at" TIMESTAMPTZ(3),
  ADD COLUMN "archived_by_user_id" UUID;

CREATE INDEX "custom_roles_organization_id_archived_at_idx"
  ON "custom_roles"("organization_id", "archived_at");

ALTER TABLE "custom_roles"
  ADD CONSTRAINT "custom_roles_archived_by_user_id_fkey"
  FOREIGN KEY ("archived_by_user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

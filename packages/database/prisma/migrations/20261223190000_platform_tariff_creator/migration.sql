-- Preserve the real actor for platform-created tariffs while retaining the
-- composite tenant-membership foreign key for organization-created tariffs.
ALTER TABLE "voice_tariffs"
    DROP CONSTRAINT "voice_tariffs_organization_id_created_by_user_id_fkey";

ALTER TABLE "voice_tariffs"
    ADD COLUMN "created_by_membership_user_id" UUID;

-- Existing rows were created through the organization route and therefore
-- already satisfy the old composite membership foreign key.
UPDATE "voice_tariffs"
SET "created_by_membership_user_id" = "created_by_user_id";

ALTER TABLE "voice_tariffs"
    ADD CONSTRAINT "voice_tariffs_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "voice_tariffs_organization_id_created_by_membership_user_i_fkey"
    FOREIGN KEY ("organization_id", "created_by_membership_user_id")
    REFERENCES "memberships"("organization_id", "user_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "voice_tariffs_organization_id_created_by_membership_user_id_idx"
    ON "voice_tariffs"("organization_id", "created_by_membership_user_id");

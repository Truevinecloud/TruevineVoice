CREATE TYPE "PlatformAdminInvitationDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

CREATE TABLE "platform_admin_invitations" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "role" "PlatformRole" NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "invited_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "accepted_by_user_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "superseded_at" TIMESTAMPTZ(3),
    "delivery_status" "PlatformAdminInvitationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "delivery_failure_code" VARCHAR(64),
    "last_sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "platform_admin_invitations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "platform_admin_invitations_token_hash_key"
    ON "platform_admin_invitations"("token_hash");
CREATE INDEX "platform_admin_invitations_email_accepted_at_revoked_at_superseded_at_idx"
    ON "platform_admin_invitations"("email", "accepted_at", "revoked_at", "superseded_at");
CREATE INDEX "platform_admin_invitations_created_at_idx"
    ON "platform_admin_invitations"("created_at");

ALTER TABLE "platform_admin_invitations"
    ADD CONSTRAINT "platform_admin_invitations_invited_by_user_id_fkey"
    FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "platform_admin_invitations"
    ADD CONSTRAINT "platform_admin_invitations_accepted_by_user_id_fkey"
    FOREIGN KEY ("accepted_by_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

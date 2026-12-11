-- ---------------------------------------------------------------------------
-- Platform registration setting (FE-002 registration management).
--
-- PURELY ADDITIVE. One platform-owned singleton row that is the runtime half
-- of the public-registration gate. Nothing existing is read, rewritten or
-- locked beyond the moment the new table is created.
--
-- TWO-GATE SAFETY MODEL
-- ---------------------
-- Public registration now requires BOTH:
--   1. the deployment-level PUBLIC_REGISTRATION_ENABLED environment flag
--      (boot-time, operator-controlled; always takes precedence — the
--      emergency disable), and
--   2. this runtime row enabled by a PLATFORM_OWNER in Super Admin
--      Settings -> Email Providers -> Registration Settings, under explicit
--      confirmation and audit.
-- Absence of the row means registration is CLOSED (fail closed). The service
-- additionally refuses to enable this row unless legal documents are
-- approved and an active, connection-verified, delivery-tested email
-- provider exists, so the runtime toggle can never open registration into a
-- platform that cannot verify email addresses. Configuring an email
-- provider never, by itself, enables registration.
--
-- ROLLBACK
-- --------
-- DROP TABLE IF EXISTS "platform_registration_settings";
-- Rolling back restores the previous behaviour (environment flag alone
-- gates registration). No data migration is needed in either direction.
-- ---------------------------------------------------------------------------

CREATE TABLE "platform_registration_settings" (
    "id" VARCHAR(48) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_registration_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_registration_settings_version_positive"
        CHECK ("version" > 0),
    CONSTRAINT "platform_registration_settings_updated_by_user_id_fkey"
        FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

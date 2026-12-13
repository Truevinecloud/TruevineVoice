-- Phase C organization lifecycle.
-- Expand/contract: add the enum and nullable-compatible defaulted column first.
-- Existing suspended_at values are preserved and mapped to SUSPENDED.
CREATE TYPE "OrganizationStatus" AS ENUM (
  'PENDING_ACTIVATION',
  'ACTIVE',
  'SUSPENDED',
  'ARCHIVED'
);

ALTER TABLE "organizations"
  ADD COLUMN "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "business_email" VARCHAR(254),
  ADD COLUMN "business_phone" VARCHAR(32),
  ADD COLUMN "country" VARCHAR(2),
  ADD COLUMN "address" VARCHAR(500);
ALTER TABLE "organizations"
  ADD COLUMN "onboarding_key" VARCHAR(128);
CREATE UNIQUE INDEX "organizations_onboarding_key_key"
  ON "organizations" ("onboarding_key");

ALTER TABLE "users"
  ADD COLUMN "first_name" VARCHAR(100),
  ADD COLUMN "last_name" VARCHAR(100),
  ADD COLUMN "phone" VARCHAR(32);

ALTER TABLE "invitations"
  ADD COLUMN "first_name" VARCHAR(100),
  ADD COLUMN "last_name" VARCHAR(100),
  ADD COLUMN "phone" VARCHAR(32);

UPDATE "organizations"
SET "status" = 'SUSPENDED'
WHERE "suspended_at" IS NOT NULL;

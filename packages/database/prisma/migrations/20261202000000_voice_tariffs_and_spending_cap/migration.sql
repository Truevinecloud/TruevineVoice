-- CreateEnum
CREATE TYPE "VoiceTariffStatus" AS ENUM ('DRAFT', 'APPROVED', 'REVOKED');

-- CreateTable
CREATE TABLE "voice_tariffs" (
    "organization_id" UUID NOT NULL,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "rate_per_second_minor" BIGINT NOT NULL,
    "customer_charge_minor" BIGINT NOT NULL DEFAULT 0,
    "status" "VoiceTariffStatus" NOT NULL DEFAULT 'DRAFT',
    "effective_from" TIMESTAMPTZ(3) NOT NULL,
    "effective_until" TIMESTAMPTZ(3),
    "provider" VARCHAR(32) NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "voice_tariffs_pkey" PRIMARY KEY ("organization_id","id"),
    CONSTRAINT "voice_tariffs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "voice_tariffs_organization_id_created_by_user_id_fkey" FOREIGN KEY ("organization_id","created_by_user_id") REFERENCES "memberships"("organization_id","user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "voice_tariffs_org_status_effective_idx" ON "voice_tariffs"("organization_id", "status", "effective_from", "effective_until");

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN "spending_cap_minor" BIGINT NOT NULL DEFAULT 0;

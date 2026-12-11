-- ---------------------------------------------------------------------------
-- Super Admin transactional email-provider management (FE-002 continuation).
--
-- PURELY ADDITIVE. Three platform-owned tables; nothing existing is read,
-- rewritten or locked beyond the moment the new tables are created. Existing
-- accounts, sessions and the legacy EMAIL_TRANSPORT environment configuration
-- are untouched: delivery keeps using the environment sender until an
-- operator deliberately saves and activates a database-managed provider.
--
-- WHY PLATFORM-OWNED
-- ------------------
-- A transactional email provider account belongs to Truevine. These tables
-- have no organization_id and no customer-facing endpoint reaches them. The
-- permission registry grants `platform:email:*` to PLATFORM_OWNER alone,
-- because an email credential can originate mail as the platform (including
-- password resets) and is not a support or technical diagnostic.
--
-- WHY THE CIPHERTEXT IS ONE COLUMN
-- --------------------------------
-- `credentials_ciphertext` is an AES-256-GCM envelope (nonce + tag +
-- ciphertext) bound to provider key + environment as authenticated data, the
-- same architecture as payment-provider credentials. The key is supplied at
-- boot (`EMAIL_PROVIDER_ENCRYPTION_KEY`, falling back to the existing
-- `PAYMENT_CREDENTIAL_ENCRYPTION_KEY`); there is no default and no key
-- material in this migration. `credential_fields` carries field names only,
-- so a read can report "configured" without decrypting a value.
--
-- ACTIVATION IS EXPLICIT AND TRANSACTIONAL
-- ------------------------------------------
-- `is_active` defaults to false. The partial unique index allows at most one
-- active configuration per environment (TEST and PRODUCTION are separate
-- sets). The CHECK below requires an encrypted credential set and a verified
-- connection before a row can be active; the service additionally requires
-- `enabled`. Saving credentials never activates a row, and a successful
-- connection test is never, by itself, activation or delivery.
--
-- DELIVERY LOGS STORE NO SECRETS
-- --------------------------------
-- `email_delivery_logs` records masked recipients only (`j***@example.com`),
-- the workflow key, provider snapshot, retry count and a sanitized failure
-- reason. Message bodies, verification/reset links and tokens are never
-- written there.
--
-- ROLLBACK
-- --------
--   DROP TABLE email_template_settings;
--   DROP TABLE email_delivery_logs;
--   DROP TABLE email_provider_configurations;
-- Safe while empty. Once credentials exist this is forward-only: encrypted
-- values cannot be reconstructed from an audit trail.
-- ---------------------------------------------------------------------------

-- CreateTable
CREATE TABLE "email_provider_configurations" (
    "id" UUID NOT NULL,
    "environment" VARCHAR(16) NOT NULL,
    "provider_key" VARCHAR(32) NOT NULL,
    "display_name" VARCHAR(80) NOT NULL,
    "smtp_host" VARCHAR(255),
    "smtp_port" INTEGER,
    "smtp_security" VARCHAR(16),
    "smtp_username" VARCHAR(255),
    "endpoint" VARCHAR(512),
    "sender_name" VARCHAR(120) NOT NULL,
    "sender_email" VARCHAR(254) NOT NULL,
    "reply_to_email" VARCHAR(254),
    "timeout_ms" INTEGER NOT NULL DEFAULT 10000,
    "credentials_ciphertext" TEXT,
    -- Prisma's scalar-list DDL is a nullable array with an empty default; the
    -- CHECK below treats NULL as "no fields" so the integrity rule still holds.
    "credential_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "configured_at" TIMESTAMPTZ(3),
    "activated_at" TIMESTAMPTZ(3),
    "deactivated_at" TIMESTAMPTZ(3),
    "connection_status" VARCHAR(24) NOT NULL DEFAULT 'UNVERIFIED',
    "last_connection_test_at" TIMESTAMPTZ(3),
    "last_connection_error" VARCHAR(300),
    "last_test_email_at" TIMESTAMPTZ(3),
    "last_test_email_status" VARCHAR(16),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_provider_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_delivery_logs" (
    "id" UUID NOT NULL,
    "provider_configuration_id" UUID,
    "provider_key" VARCHAR(32) NOT NULL,
    "provider_label" VARCHAR(120) NOT NULL,
    "environment" VARCHAR(16) NOT NULL,
    "workflow" VARCHAR(48) NOT NULL,
    "recipient_masked" VARCHAR(254) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "transport" VARCHAR(20) NOT NULL,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "provider_message_ref" VARCHAR(255),
    "failure_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_delivery_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_template_settings" (
    "template" VARCHAR(48) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_template_settings_pkey" PRIMARY KEY ("template")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_provider_configurations_environment_display_name_key"
    ON "email_provider_configurations"("environment", "display_name");

-- CreateIndex
CREATE INDEX "email_provider_configurations_environment_is_active_idx"
    ON "email_provider_configurations"("environment", "is_active");

-- At most one active configuration per environment. TEST and PRODUCTION are
-- independent sets with one active sender each; switching is a deliberate
-- transaction in the service, never two live credential sets at once.
CREATE UNIQUE INDEX "email_provider_configurations_one_active_per_environment"
    ON "email_provider_configurations"("environment")
    WHERE "is_active";

-- CreateIndex
CREATE INDEX "email_delivery_logs_created_at_idx"
    ON "email_delivery_logs"("created_at" DESC);

-- CreateIndex
CREATE INDEX "email_delivery_logs_status_idx"
    ON "email_delivery_logs"("status");

-- CreateIndex
CREATE INDEX "email_delivery_logs_workflow_idx"
    ON "email_delivery_logs"("workflow");

-- CreateIndex
CREATE INDEX "email_delivery_logs_provider_configuration_id_idx"
    ON "email_delivery_logs"("provider_configuration_id");

-- AddForeignKey
ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_updated_by_user_id_fkey"
    FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey: history survives provider deletion via the snapshot columns.
ALTER TABLE "email_delivery_logs"
    ADD CONSTRAINT "email_delivery_logs_provider_configuration_id_fkey"
    FOREIGN KEY ("provider_configuration_id") REFERENCES "email_provider_configurations"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_template_settings"
    ADD CONSTRAINT "email_template_settings_updated_by_user_id_fkey"
    FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Credential presence is internally consistent: a configured row always has
-- an encrypted envelope and at least one named field; an unconfigured row
-- has none.
ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_credentials_presence"
    CHECK (
        ("configured_at" IS NULL AND "credentials_ciphertext" IS NULL AND coalesce(cardinality("credential_fields"), 0) = 0)
        OR
        ("configured_at" IS NOT NULL AND "credentials_ciphertext" IS NOT NULL AND coalesce(cardinality("credential_fields"), 0) > 0)
    );

-- Activation requires a usable, connection-verified credential set. Saving
-- credentials or passing a connection test never flips `is_active` by itself.
ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_active_requires_verified_credentials"
    CHECK (
        NOT "is_active"
        OR ("credentials_ciphertext" IS NOT NULL AND "connection_status" = 'VERIFIED')
    );

-- `activated_at`/`deactivated_at` describe the current activation cycle. Audit
-- history, not this row, carries the sequence of earlier activations.
ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_activation_timestamps"
    CHECK (
        ("is_active" AND "activated_at" IS NOT NULL AND "deactivated_at" IS NULL)
        OR
        (NOT "is_active" AND ("activated_at" IS NULL OR "deactivated_at" IS NOT NULL))
    );

ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_environment_values"
    CHECK ("environment" IN ('TEST', 'PRODUCTION'));

ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_connection_status_values"
    CHECK ("connection_status" IN ('UNVERIFIED', 'VERIFIED', 'FAILED', 'SENDER_VERIFICATION_REQUIRED'));

ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_test_email_status_values"
    CHECK ("last_test_email_status" IS NULL OR "last_test_email_status" IN ('ACCEPTED', 'FAILED'));

ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_timeout_positive"
    CHECK ("timeout_ms" > 0 AND "timeout_ms" <= 120000);

-- Optimistic concurrency starts at one and only increases.
ALTER TABLE "email_provider_configurations"
    ADD CONSTRAINT "email_provider_configurations_version_positive"
    CHECK ("version" > 0);

ALTER TABLE "email_delivery_logs"
    ADD CONSTRAINT "email_delivery_logs_status_values"
    CHECK ("status" IN ('ACCEPTED', 'FAILED', 'NOT_SENT'));

ALTER TABLE "email_delivery_logs"
    ADD CONSTRAINT "email_delivery_logs_retry_count_nonnegative"
    CHECK ("retry_count" >= 0);

ALTER TABLE "email_template_settings"
    ADD CONSTRAINT "email_template_settings_version_positive"
    CHECK ("version" > 0);

-- Email verification tokens for public registration (FE-002)
-- 
-- This table stores single-use tokens for verifying email addresses during
-- public registration. The raw token is only ever in the email; the database
-- stores only its SHA-256 digest. A token is consumed when the user clicks
-- the verification link, which activates their account.

CREATE TABLE email_verification_tokens (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash      varchar(64) NOT NULL UNIQUE,
    created_at      timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL,
    used_at         timestamptz
);

CREATE INDEX idx_email_verification_tokens_user_id ON email_verification_tokens(user_id);
CREATE INDEX idx_email_verification_tokens_expires_at ON email_verification_tokens(expires_at);

COMMENT ON TABLE email_verification_tokens IS 'Single-use email verification tokens for public registration. Only the digest is stored.';

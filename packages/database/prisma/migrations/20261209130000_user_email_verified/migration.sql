-- Add email_verified column to users table (FE-002)
--
-- Tracks whether a user has verified their email address. Public registration
-- creates users with email_verified = false; the verification link sets it to true.
-- Sign-in is denied until email_verified = true.

ALTER TABLE users ADD COLUMN email_verified boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN users.email_verified IS 'Whether the user has verified their email address.';

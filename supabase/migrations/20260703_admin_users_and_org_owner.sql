-- Create admin_users table if it doesn't exist
CREATE TABLE IF NOT EXISTS admin_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS admin_users_email_idx ON admin_users(email);

-- Add assigned_to_admin_email column to organizations if it doesn't exist
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS assigned_to_admin_email TEXT;

-- Seed initial admin users. No passwords here: each admin sets one with
-- "Forgot password?" on /admin/login (see 20261217_admin_users_hashed_passwords.sql).
INSERT INTO admin_users (email, password_hash, full_name, is_active)
VALUES
  ('sharyyoru@gmail.com',   '!no-password', 'Admin',    true),
  ('charline@aliice.app',   '!no-password', 'Charline', true),
  ('info@aliice.app',       '!no-password', 'Aliice',   true)
ON CONFLICT (email) DO NOTHING;

-- Admin portal (aliice.app/admin): hashed passwords, one-time reset links,
-- login lockout, and no browser access to admin_users.
--
-- IMPORTANT: this wipes every stored admin password, because they were kept
-- as readable text. After it runs, nobody can sign in to /admin until they set
-- a new password with "Forgot password?" on the sign-in page.
-- Run it just before the new code goes live. The new code needs these
-- columns; the old code keeps working for sessions but can't log anyone in.

begin;

alter table public.admin_users alter column password_hash drop not null;

alter table public.admin_users
  add column if not exists password_changed_at timestamptz,
  add column if not exists password_reset_token_hash text,
  add column if not exists password_reset_expires_at timestamptz,
  add column if not exists password_reset_sent_at timestamptz,
  add column if not exists failed_login_count integer not null default 0,
  add column if not exists locked_until timestamptz;

create unique index if not exists admin_users_reset_token_idx
  on public.admin_users (password_reset_token_hash)
  where password_reset_token_hash is not null;

-- Remove every readable password. Only scrypt hashes made by the new code stay.
-- password_changed_at = now() also ends every session issued before this point.
update public.admin_users
set password_hash = null,
    password_changed_at = now()
where password_hash is null
   or password_hash not like 'scrypt$%';

-- Only the server (service role) uses this table. Clinic staff signed in to
-- the clinic app could read it through the staff_all policy; that ends here.
drop policy if exists staff_all on public.admin_users;
revoke all on public.admin_users from anon, authenticated;

commit;

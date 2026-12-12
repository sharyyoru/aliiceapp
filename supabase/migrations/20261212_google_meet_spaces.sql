-- ============================================================
-- Google Meet REST API v2 Spaces for clinic appointments
-- - Ensures google_meet_connections and legacy columns exist
--   (in case 20261118_google_meet.sql has not been applied yet).
-- - Stores meet_url (Space.meetingUri) and meet_space_name (Space.name)
--   created via POST https://meet.googleapis.com/v2/spaces with
--   config.accessType = OPEN.
-- - Keeps meet_link in sync for backward compatibility.
-- Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS google_meet_connections (
  owner_key     TEXT PRIMARY KEY, -- 'org:<organization_id>' or 'user:<user_id>'
  google_email  TEXT NOT NULL,
  access_token  TEXT,
  refresh_token TEXT,
  token_expiry  TIMESTAMPTZ,
  scope         TEXT,
  connected_by  UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tokens are only ever read by the service role (API routes).
ALTER TABLE google_meet_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON google_meet_connections FROM anon, authenticated;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS meet_link TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS google_event_id TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS google_event_owner TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS meet_url TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS meet_space_name TEXT;

-- Backfill meet_url from legacy meet_link where present.
UPDATE appointments
SET meet_url = meet_link
WHERE meet_url IS NULL AND meet_link IS NOT NULL;

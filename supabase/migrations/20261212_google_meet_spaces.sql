-- ============================================================
-- Google Meet REST API v2 Spaces for clinic appointments
-- - Stores meet_url (Space.meetingUri) and meet_space_name (Space.name)
--   created via POST https://meet.googleapis.com/v2/spaces with
--   config.accessType = OPEN.
-- - Keeps meet_link in sync for backward compatibility.
-- Safe to re-run.
-- ============================================================

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS meet_url TEXT;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS meet_space_name TEXT;

-- Backfill meet_url from legacy meet_link where present.
UPDATE appointments
SET meet_url = meet_link
WHERE meet_url IS NULL AND meet_link IS NOT NULL;

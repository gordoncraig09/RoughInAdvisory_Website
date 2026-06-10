-- =============================================================================
-- CONDUIT — D1 migration 006 (D-129): portal_albums.event_date.
--
-- Apply via wrangler BEFORE the next publish:
--
--   npx wrangler d1 execute conduit-published --remote --command \
--     "ALTER TABLE portal_albums ADD COLUMN event_date TEXT"
--
-- PM-settable date stamp for the album (separate from created_at which
-- is the system-stamped row-insert time). Portal renders it below the
-- album name; PM page does too. Nullable — falls back to created_at
-- when not set.
-- =============================================================================

ALTER TABLE portal_albums ADD COLUMN event_date TEXT;

-- =============================================================================
-- CONDUIT — D1 migration 005 (D-128): portal_albums table + portal_photos.album_id.
--
-- Apply via wrangler BEFORE the next publish push:
--
--   npx wrangler d1 execute conduit-published --remote --command \
--     "CREATE TABLE IF NOT EXISTS portal_albums (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT, phase_id TEXT REFERENCES phases(id) ON DELETE SET NULL, sub_category TEXT, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, source_subset_hash TEXT NOT NULL)"
--
--   npx wrangler d1 execute conduit-published --remote --command \
--     "CREATE INDEX IF NOT EXISTS idx_portal_albums_project_created ON portal_albums(project_id, sort_order ASC, created_at DESC)"
--
--   npx wrangler d1 execute conduit-published --remote --command \
--     "ALTER TABLE portal_photos ADD COLUMN album_id TEXT REFERENCES portal_albums(id) ON DELETE CASCADE"
--
-- D-128 pivot: photos belong to PM-authored albums. The portal renders
-- albums as the primary grouping (name header, then photo grid below).
-- Per-photo metadata (date, filename) is no longer surfaced in the UI.
-- =============================================================================

CREATE TABLE IF NOT EXISTS portal_albums (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  description         TEXT,
  phase_id            TEXT REFERENCES phases(id) ON DELETE SET NULL,
  sub_category        TEXT,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  source_subset_hash  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_portal_albums_project_created
  ON portal_albums(project_id, sort_order ASC, created_at DESC);

ALTER TABLE portal_photos
  ADD COLUMN album_id TEXT REFERENCES portal_albums(id) ON DELETE CASCADE;

-- =============================================================================
-- CONDUIT — D1 migration 007 (D-130): client_uploaded_albums + client_uploaded_photos.album_id.
--
-- Apply via wrangler:
--
--   npx wrangler d1 execute conduit-published --remote --command "CREATE TABLE IF NOT EXISTS client_uploaded_albums (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, event_date TEXT, created_at TEXT NOT NULL)"
--   npx wrangler d1 execute conduit-published --remote --command "CREATE INDEX IF NOT EXISTS idx_cua_project_created ON client_uploaded_albums(project_id, created_at DESC)"
--   npx wrangler d1 execute conduit-published --remote --command "ALTER TABLE client_uploaded_photos ADD COLUMN album_id TEXT"
--
-- Mirrors the PM-side album model (D-128 + D-129) but for client uploads.
-- Clients create albums via the portal "My photos" tab; each album holds
-- the photos they share with the PM. PIN gate applies to all CRUD.
--
-- R2 layout for new uploads: `client_uploads/<project_id>/<album_id>/<photo_id>.<ext>`.
-- Legacy uploads (pre-D-130) keep their existing `<project_id>/<photo_id>.<ext>` key
-- and album_id stays NULL.
-- =============================================================================

CREATE TABLE IF NOT EXISTS client_uploaded_albums (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  event_date  TEXT,                                                       -- ISO 8601 YYYY-MM-DD; nullable
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cua_project_created
  ON client_uploaded_albums(project_id, created_at DESC);

ALTER TABLE client_uploaded_photos ADD COLUMN album_id TEXT;

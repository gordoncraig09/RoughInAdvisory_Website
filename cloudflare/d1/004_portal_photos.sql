-- =============================================================================
-- CONDUIT — D1 migration 004 (D-124): portal_photos table for the
-- PM-pushed photo gallery on the Cloudflare client portal.
--
-- Apply via wrangler BEFORE the next publish push (otherwise the
-- cloudPublisher INSERT into portal_photos fails with "no such table"):
--
--   wrangler d1 execute conduit-published --remote `
--     --file=cloudflare/d1/004_portal_photos.sql
--
-- The Stage A portal page (D-124 first deploy) shows a placeholder
-- "Photos shared by your project manager will appear here" block when
-- this table is missing or empty. That's the safe degraded state — no
-- code path on the portal references undefined columns.
-- =============================================================================

-- ----------------------- portal_photos -----------------------
-- PM-promoted photos that cross to the client portal. Source-of-truth
-- lives in local SQLite `documents` (document_type='Photo' AND
-- is_visible_to_portal=1); this D1 table is a derived snapshot from the
-- most recent publish. Each row has matching bytes in the R2 bucket
-- under the `r2_key` column.
--
-- Per-project DELETE+INSERT semantics on publish (matches the pattern
-- used for projects/phases/tasks/permits/activity_log). When a PM
-- un-promotes a photo locally, the next publish DELETEs the rows for
-- that project and re-INSERTs only the rows whose is_visible_to_portal
-- still equals 1. Orphaned R2 objects from un-promotions are NOT
-- swept here — cloudPublisher does a best-effort R2 cleanup on publish
-- (deletes objects whose keys aren't in the new insert set).
CREATE TABLE IF NOT EXISTS portal_photos (
  id                              TEXT PRIMARY KEY,                                 -- mirrors local documents.id
  project_id                      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_id                        TEXT REFERENCES phases(id) ON DELETE SET NULL,    -- nullable: project-level photos with no phase tag
  portal_title                    TEXT,                                             -- PM-authored headline; NULL → "Untitled photo" fallback at render
  uploaded_at                     TEXT NOT NULL,                                    -- ISO 8601 UTC; mirrors documents.uploaded_at at the source
  r2_key                          TEXT NOT NULL,                                    -- object key in the conduit-photos R2 bucket
  content_type                    TEXT NOT NULL,                                    -- 'image/jpeg' / 'image/png' / etc.
  size_bytes                      INTEGER NOT NULL DEFAULT 0,                       -- file size at publish time
  document_name                   TEXT,                                             -- original filename on disk; surfaced as fallback caption
  -- bookkeeping
  source_subset_hash              TEXT NOT NULL                                     -- which publish wrote this row; deterministic across re-publishes
);

-- Render-order index. Portal lists photos newest-first within a phase
-- (chronological is right per memory feedback_photos_one_directional_from_pm.md
-- "those photos upload in proper order with date").
CREATE INDEX IF NOT EXISTS idx_portal_photos_project_phase_time
  ON portal_photos(project_id, phase_id, uploaded_at DESC);

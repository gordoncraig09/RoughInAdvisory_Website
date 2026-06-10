-- =============================================================================
-- CONDUIT — Cloudflare D1 published-subset schema (Build E.7.1, D-081)
--
-- Paste this entire file into your D1 database's "Console" tab in the
-- Cloudflare dashboard and click "Execute". Or use the wrangler CLI:
--   wrangler d1 execute conduit-published --file=cloudflare/d1/001_published_subset_schema.sql
--
-- This is the PUBLIC subset only — privacy filters per ARCHITECTURE.md §11
-- mean private fields (PM scratchpads, contract values flagged as hidden,
-- AI-call history, audit trail, drafts) NEVER cross to this database. The
-- columns are deliberately minimal — just what a client needs on the portal.
--
-- D1 is SQLite-based, so this file is in SQLite syntax — same dialect as
-- Conduit's local database. No Postgres-isms (TIMESTAMPTZ, SERIAL,
-- BOOLEAN). All types are SQLite primitives.
--
-- Idempotent: re-running the file is safe (CREATE TABLE IF NOT EXISTS).
-- =============================================================================

-- ----------------------- projects (top-level) -----------------------
CREATE TABLE IF NOT EXISTS projects (
  id                              TEXT PRIMARY KEY,                                 -- mirrors local UUID
  slug                            TEXT NOT NULL UNIQUE,                             -- portal URL key: /projects/<slug>
  name                            TEXT NOT NULL,
  project_type                    TEXT NOT NULL,
  client_name                     TEXT,
  city_state                      TEXT,
  overall_status                  TEXT NOT NULL,
  status_banner_visible           INTEGER NOT NULL DEFAULT 1,                       -- 0/1 boolean
  target_completion_date          TEXT,                                             -- 'YYYY-MM-DD'
  target_completion_visible       INTEGER NOT NULL DEFAULT 1,
  construction_value              REAL,
  construction_value_visible      INTEGER NOT NULL DEFAULT 0,
  color_tag                       TEXT,
  client_pin_hash                 TEXT,                                             -- bcrypt; null = no PIN required
  -- bookkeeping (sourced from local Conduit on each publish)
  last_published_at               TEXT NOT NULL,                                    -- ISO 8601 UTC
  source_subset_hash              TEXT NOT NULL                                     -- sha-256 of the published payload at write time
);

-- ----------------------- phases (visible per is_visible_to_client=1) -----------------------
CREATE TABLE IF NOT EXISTS phases (
  id                              TEXT PRIMARY KEY,
  project_id                      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_number                    INTEGER NOT NULL,
  phase_name                      TEXT NOT NULL,
  phase_category                  TEXT,
  status                          TEXT NOT NULL,
  percent_complete                INTEGER NOT NULL DEFAULT 0,
  target_start_date               TEXT,
  target_end_date                 TEXT,
  actual_start_date               TEXT,
  actual_end_date                 TEXT,
  published_notes                 TEXT,                                             -- the curated client-facing summary
  UNIQUE (project_id, phase_number)
);
CREATE INDEX IF NOT EXISTS idx_phases_project ON phases(project_id, phase_number);

-- ----------------------- tasks (all tasks under visible phases — D-131) -----------------------
CREATE TABLE IF NOT EXISTS tasks (
  id                              TEXT PRIMARY KEY,
  project_id                      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_id                        TEXT NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  task_number                     INTEGER NOT NULL,
  task_text                       TEXT NOT NULL,
  task_description                TEXT,
  task_group                      TEXT,
  is_complete                     INTEGER NOT NULL DEFAULT 0,
  is_critical                     INTEGER NOT NULL DEFAULT 0,
  due_date                        TEXT,
  completed_date                  TEXT,
  published_note                  TEXT                                              -- per-task client-facing comment
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, phase_id, task_number);

-- ----------------------- permits (is_visible_to_client=1 only) -----------------------
CREATE TABLE IF NOT EXISTS permits (
  id                              TEXT PRIMARY KEY,
  project_id                      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_id                        TEXT REFERENCES phases(id) ON DELETE SET NULL,
  permit_type                     TEXT NOT NULL,
  jurisdiction                    TEXT,
  permit_number                   TEXT,
  status                          TEXT NOT NULL,
  application_date                TEXT,
  issued_date                     TEXT,
  expiration_date                 TEXT,
  published_summary               TEXT
);
CREATE INDEX IF NOT EXISTS idx_permits_project ON permits(project_id);

-- ----------------------- activity_log (is_published=1 only) -----------------------
-- Private notes stay on the local box. Only the curated published_summary
-- crosses, alongside the timestamp + log_type + manual sort order so the
-- portal can render the chronological-or-pinned activity stream per ARCH §3.1.
--
-- D-122 (migration 003) added entry_title / is_urgent / task_id / is_published
-- so the Cloudflare portal can render the same <ProjectPage viewMode="portal" />
-- component tree the PM uses on the Overview.
CREATE TABLE IF NOT EXISTS activity_log (
  id                              TEXT PRIMARY KEY,
  project_id                      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_id                        TEXT REFERENCES phases(id) ON DELETE SET NULL,
  task_id                         TEXT,                                             -- D-122; links to tasks.id when entry is tied to a specific task. Loose FK (D1 tasks may have been pruned).
  permit_id                       TEXT REFERENCES permits(id) ON DELETE SET NULL,
  log_type                        TEXT NOT NULL,
  section_key                     TEXT,
  event_timestamp                 TEXT NOT NULL,
  manual_sort_order               INTEGER NOT NULL DEFAULT 0,
  published_summary               TEXT NOT NULL,                                    -- the curated client-facing entry
  entry_title                     TEXT,                                             -- D-122; clean prominent row headline (mirrors tasks.task_text). NULL → fallback to "<log_type> on <phase_name>".
  is_urgent                       INTEGER NOT NULL DEFAULT 0,                       -- D-122; 0/1 boolean. Red wash on the row when 1.
  is_published                    INTEGER NOT NULL DEFAULT 1,                       -- D-122; always 1 in the published subset (cloudPublisher already filters). Stored explicitly so the schema is honest about row state.
  contact_name_text               TEXT
);
CREATE INDEX IF NOT EXISTS idx_activity_published_sorted
  ON activity_log(project_id, manual_sort_order, event_timestamp DESC);

-- =============================================================================
-- portal_albums — PM-authored photo albums (D-128, migration 005)
-- =============================================================================
-- Album-centric photo grouping. The PM creates albums (e.g. "Week 1
-- Construction") on the management side; the visible ones cross to D1
-- alongside their constituent portal_photos rows. Album.is_visible_to_portal
-- gates the entire album; per-photo visibility is no longer used.
CREATE TABLE IF NOT EXISTS portal_albums (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  description         TEXT,
  phase_id            TEXT REFERENCES phases(id) ON DELETE SET NULL,
  sub_category        TEXT,
  event_date          TEXT,                       -- D-129; PM-settable date (YYYY-MM-DD)
  sort_order          INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  source_subset_hash  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_portal_albums_project_created
  ON portal_albums(project_id, sort_order ASC, created_at DESC);

-- =============================================================================
-- portal_photos — PM-promoted photos (D-124, migration 004; album_id D-128)
-- =============================================================================
-- PM-promoted photos that cross to the client portal. Source-of-truth
-- lives in local SQLite `documents` (document_type='Photo' AND
-- is_visible_to_portal=1); this D1 table is a derived snapshot from
-- the most recent publish. Each row has matching bytes in the R2
-- bucket under `r2_key`.
CREATE TABLE IF NOT EXISTS portal_photos (
  id                              TEXT PRIMARY KEY,
  project_id                      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  phase_id                        TEXT REFERENCES phases(id) ON DELETE SET NULL,
  album_id                        TEXT REFERENCES portal_albums(id) ON DELETE CASCADE,  -- D-128
  portal_title                    TEXT,
  uploaded_at                     TEXT NOT NULL,
  r2_key                          TEXT NOT NULL,
  content_type                    TEXT NOT NULL,
  size_bytes                      INTEGER NOT NULL DEFAULT 0,
  document_name                   TEXT,
  source_subset_hash              TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_portal_photos_project_phase_time
  ON portal_photos(project_id, phase_id, uploaded_at DESC);

-- =============================================================================
-- publish_log — bookkeeping (audit trail of every push from local Conduit)
-- =============================================================================
CREATE TABLE IF NOT EXISTS publish_log (
  id                              INTEGER PRIMARY KEY AUTOINCREMENT,
  published_at                    TEXT NOT NULL,                                    -- ISO 8601 UTC
  project_id                      TEXT NOT NULL,
  source_subset_hash              TEXT NOT NULL,
  rows_written                    TEXT NOT NULL,                                    -- JSON: { projects: 1, phases: 11, tasks: 27, ... }
  conduit_version                 TEXT
);
CREATE INDEX IF NOT EXISTS idx_publish_log_project ON publish_log(project_id, published_at DESC);

-- =============================================================================
-- Read-access posture (E.7.3)
-- =============================================================================
-- D1 doesn't have Postgres-style Row-Level Security. The client portal
-- (E.7.3) will read from D1 via Cloudflare Workers — the Worker enforces
-- the per-project PIN check (against client_pin_hash above) and only
-- returns the requested project's rows. The D1 database itself is not
-- exposed publicly; only the Worker has direct access via its binding.
--
-- The Worker config + auth code lives in cloudflare/workers/portal/ when
-- E.7.3 ships.
-- =============================================================================

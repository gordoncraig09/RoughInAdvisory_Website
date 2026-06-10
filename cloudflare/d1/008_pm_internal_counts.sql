-- =============================================================================
-- D-134 — pm_internal_counts_json on projects
--
-- Adds a JSON column to the D1 `projects` table that carries PM-internal
-- volume counts (notes / tracked_documents / tracked_plans / pay_apps).
-- These tables are PM-private and never push their actual rows — but the
-- COUNTS are pushed so the portal's counts strip can render the
-- "behind-scenes work volume" signal that memory
-- (feedback_portal_shows_overview_counts.md) calls for.
--
-- Privacy contract intact: only the integer counts cross. Names, contents,
-- amounts, dates of these records stay strictly in the local SQLite.
--
-- Run via:
--   wrangler d1 execute conduit-published --remote --file=cloudflare/d1/008_pm_internal_counts.sql
-- =============================================================================

ALTER TABLE projects ADD COLUMN pm_internal_counts_json TEXT;

-- =============================================================================
-- CONDUIT — D1 migration 003 (D-122): activity_log fields for the unified
-- portal render tree.
--
-- Apply BEFORE the next `Publish` push from Conduit. Run via wrangler:
--   wrangler d1 execute conduit-published \
--     --remote --file=cloudflare/d1/003_activity_log_portal_fields.sql
--
-- HARD #2 (D-122) wires the Cloudflare portal to render the SAME
-- ProjectPage component the PM uses on the Overview, in portal viewmode.
-- ProjectPage reads four activity_log fields that don't exist on the
-- existing D1 schema (D-106 / D-108 / D-052 added them to the local
-- SQLite). All four are NULL-safe; existing WDG013 frozen data keeps
-- working unchanged (the additive columns just default NULL).
--
--   entry_title       — D-108. Clean prominent row headline (mirrors
--                       tasks.task_text). NULL → falls back to
--                       "<log_type> on <phase_name>" at render time.
--   is_urgent         — D-106. 0/1 boolean. Drives the red-wash row
--                       background in <ClientUpdatesHeadlines> +
--                       linked-update cards.
--   task_id           — D-052 era. Links an activity_log entry to a
--                       specific task. ProjectPage uses it to render
--                       the linked-update card under the matching
--                       InlineTaskRow inside an expanded phase.
--   is_published      — Always 1 in the published subset (the
--                       cloudPublisher filter `is_published = 1` keeps
--                       drafts off D1 entirely). Stored explicitly
--                       anyway so the schema is honest about the row's
--                       state, and so ProjectPage's portal-side query
--                       (`is_published: 1` filter) is a no-op at the
--                       data layer instead of a synthesized constant.
--
-- Idempotency: SQLite doesn't support `ADD COLUMN IF NOT EXISTS`. The
-- migration is safe to re-run only on databases that haven't been
-- migrated; on a second run it'll error out with "duplicate column
-- name", which is the correct signal. The migration is single-shot
-- on initial deploy.
-- =============================================================================

ALTER TABLE activity_log ADD COLUMN entry_title TEXT;
ALTER TABLE activity_log ADD COLUMN is_urgent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE activity_log ADD COLUMN task_id TEXT;
ALTER TABLE activity_log ADD COLUMN is_published INTEGER NOT NULL DEFAULT 1;

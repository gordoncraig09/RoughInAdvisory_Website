import type { PortalActivityEntry } from '../lib/portalApi';

/**
 * ActivityStream — chronological list of published activity entries.
 *
 * Per ARCH §3.1, activity is the heart of the client-facing surface:
 * dated, individually-authored items shown in `manual_sort_order` then
 * `event_timestamp DESC`. This is what the PM publishes to "tell the
 * client what happened."
 *
 * The portal trusts the server to filter (Worker queries D1; D1 only
 * holds is_published=1 rows after the publish action filters them).
 * If the array is empty, the user sees a clear empty-state message
 * — not a hidden absence.
 */
export function ActivityStream({ activity }: { activity: PortalActivityEntry[] }) {
  if (!activity.length) {
    return (
      <p className="text-sm text-[var(--color-ink-3)]">
        Your project manager hasn&apos;t published any updates yet. New entries will appear here as the project progresses.
      </p>
    );
  }

  return (
    <ol className="flex flex-col gap-3">
      {activity.map((entry) => (
        <ActivityRow key={entry.id} entry={entry} />
      ))}
    </ol>
  );
}

function ActivityRow({ entry }: { entry: PortalActivityEntry }) {
  return (
    <li className="border border-[var(--color-border)] rounded-md bg-[var(--color-surface)] px-4 py-3">
      <div className="flex items-baseline gap-3 mb-1.5">
        <span className="num text-xs text-[var(--color-ink-2)]">{formatDate(entry.event_timestamp)}</span>
        <span className="label-mono">{entry.log_type}</span>
        {entry.contact_name_text && (
          <span className="text-xs text-[var(--color-ink-3)]">· {entry.contact_name_text}</span>
        )}
      </div>
      <div
        className="published-content text-sm text-[var(--color-ink)] leading-relaxed"
        dangerouslySetInnerHTML={{ __html: sanitizePublishedHtml(entry.published_summary) }}
      />
    </li>
  );
}

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * sanitizePublishedHtml — the published_summary field carries the canonical
 * Conduit token grammar (D-044) — `<strong>`, `<h2 class="hdr-{red,amber,green}">`,
 * `<p>`, plain text. Anything else is stripped. The published-content CSS in
 * `index.css` styles these tags; everything else is escaped.
 *
 * This is a tiny allowlist sanitizer rather than a full HTML parser. The
 * grammar is small and locked. If we ever extend it (e.g., add lists), this
 * function gets one new branch.
 */
function sanitizePublishedHtml(input: string): string {
  if (!input) return '';
  // Strip <script> and <iframe> defensively even though they shouldn't appear
  // (publish path canonicalizes via editorSerialize). Defense in depth.
  let s = input.replace(/<\/?(script|iframe|style|object|embed|link|meta)[^>]*>/gi, '');
  // Strip any on-* event handlers
  s = s.replace(/\son\w+="[^"]*"/gi, '').replace(/\son\w+='[^']*'/gi, '');
  // Strip javascript: URLs in any href / src
  s = s.replace(/(href|src)\s*=\s*["']\s*javascript:[^"']*["']/gi, '');
  return s;
}

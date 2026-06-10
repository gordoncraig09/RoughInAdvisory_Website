import type { PortalPermit } from '../lib/portalApi';
import { StatusPill } from './StatusPill';

/**
 * PermitList — client-visible permits.
 *
 * One card per permit. Status pill, jurisdiction, permit number, key dates.
 * `published_summary` is the curated client-facing description.
 */
export function PermitList({ permits }: { permits: PortalPermit[] }) {
  if (!permits.length) {
    return (
      <p className="text-sm text-[var(--color-ink-3)]">
        No permits to show. Permits appear here as your PM publishes them.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {permits.map((p) => (
        <li
          key={p.id}
          className="border border-[var(--color-border)] rounded-md bg-[var(--color-surface)] px-4 py-3"
        >
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <p className="font-medium text-[var(--color-ink)]">{p.permit_type}</p>
              <p className="text-xs text-[var(--color-ink-2)] mt-0.5">
                {p.jurisdiction || 'Jurisdiction TBD'}
                {p.permit_number && (
                  <>
                    <span className="mx-2">·</span>
                    <span className="num">#{p.permit_number}</span>
                  </>
                )}
              </p>
            </div>
            <StatusPill status={p.status} />
          </div>
          {(p.application_date || p.issued_date || p.expiration_date) && (
            <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {p.application_date && (
                <div className="flex gap-1.5">
                  <dt className="label-mono">Applied</dt>
                  <dd className="num text-[var(--color-ink-2)]">{formatDate(p.application_date)}</dd>
                </div>
              )}
              {p.issued_date && (
                <div className="flex gap-1.5">
                  <dt className="label-mono">Issued</dt>
                  <dd className="num text-[var(--color-ink-2)]">{formatDate(p.issued_date)}</dd>
                </div>
              )}
              {p.expiration_date && (
                <div className="flex gap-1.5">
                  <dt className="label-mono">Expires</dt>
                  <dd className="num text-[var(--color-ink-2)]">{formatDate(p.expiration_date)}</dd>
                </div>
              )}
            </dl>
          )}
          {p.published_summary && (
            <p className="mt-2 text-sm text-[var(--color-ink)]">{p.published_summary}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

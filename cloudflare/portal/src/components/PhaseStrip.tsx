import clsx from 'clsx';
import type { PortalPhase } from '../lib/portalApi';
import { statusSemantic } from '../lib/colors';

/**
 * PhaseStrip — horizontal phase progress strip.
 *
 * Each phase is a small card with phase number, name, status dot, and a
 * thin progress bar. Compact enough that 11 phases (ground-up restaurant)
 * fit on a desktop browser without horizontal scroll; on narrow viewports
 * the strip wraps to multiple rows.
 */
export function PhaseStrip({ phases }: { phases: PortalPhase[] }) {
  if (!phases.length) {
    return <p className="text-sm text-[var(--color-ink-3)]">No phases published yet.</p>;
  }

  return (
    <ol className="flex flex-wrap gap-2">
      {phases.map((p) => (
        <PhaseCell key={p.id} phase={p} />
      ))}
    </ol>
  );
}

function PhaseCell({ phase }: { phase: PortalPhase }) {
  const sem = statusSemantic(phase.status);
  const barColor: Record<typeof sem, string> = {
    success: 'bg-[var(--color-success)]',
    warning: 'bg-[var(--color-warning)]',
    danger:  'bg-[var(--color-danger)]',
    neutral: 'bg-[var(--color-ink-3)]',
  };
  const dotColor: Record<typeof sem, string> = {
    success: 'bg-[var(--color-success)]',
    warning: 'bg-[var(--color-warning)]',
    danger:  'bg-[var(--color-danger)]',
    neutral: 'bg-[var(--color-ink-3)]',
  };

  return (
    <li
      className={clsx(
        'flex-1 min-w-[140px] max-w-[220px]',
        'border border-[var(--color-border)] rounded-md bg-[var(--color-surface)] px-3 py-2',
      )}
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="label-mono num">{String(phase.phase_number).padStart(2, '0')}</span>
        <span className={clsx('inline-block w-2 h-2 rounded-full', dotColor[sem])} aria-label={phase.status} />
      </div>
      <p className="text-sm font-medium text-[var(--color-ink)] leading-tight truncate">{phase.phase_name}</p>
      <div className="mt-2 h-1 rounded-full bg-[var(--color-surface-2)] overflow-hidden">
        <div
          className={clsx('h-full transition-all', barColor[sem])}
          style={{ width: `${Math.max(0, Math.min(100, phase.percent_complete))}%` }}
        />
      </div>
      <p className="mt-1 text-[10px] text-[var(--color-ink-3)] num">{phase.percent_complete}%</p>
    </li>
  );
}

import type { PortalProject } from '../lib/portalApi';
import { ProjectColorBar } from './ProjectColorBar';
import { StatusPill } from './StatusPill';

/**
 * PortalHeader — the top of every project page in the portal.
 *
 * Renders (per ARCH §11):
 *   - 12px project color stripe
 *   - Project name + city/state + (optional) target completion + status pill
 *   - "Last updated" line with the most recent publish timestamp
 *
 * Construction value is intentionally absent unless `construction_value_visible`
 * is 1 — visibility flags from the main app project row gate this.
 */
export function PortalHeader({ project }: { project: PortalProject }) {
  return (
    <header className="bg-[var(--color-surface)] border-b border-[var(--color-border)]">
      <ProjectColorBar colorTag={project.color_tag} height={12} />
      <div className="max-w-5xl mx-auto px-6 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-[var(--color-ink)] tracking-tight">
              {project.client_name || project.name}
            </h1>
            {project.city_state && (
              <p className="text-sm text-[var(--color-ink-2)] mt-0.5">{project.city_state}</p>
            )}
            {project.client_name && project.client_name !== project.name && (
              <p className="label-mono mt-2">{project.name}</p>
            )}
          </div>

          <div className="flex flex-col items-end gap-2">
            {project.status_banner_visible === 1 && (
              <StatusPill status={project.overall_status} />
            )}
            {project.target_completion_visible === 1 && project.target_completion_date && (
              <p className="text-sm text-[var(--color-ink-2)]">
                <span className="label-mono mr-2">Target completion</span>
                <span className="num">{formatDate(project.target_completion_date)}</span>
              </p>
            )}
            {project.construction_value_visible === 1 && project.construction_value != null && (
              <p className="text-sm text-[var(--color-ink-2)]">
                <span className="label-mono mr-2">Construction value</span>
                <span className="num">${formatCurrency(project.construction_value)}</span>
              </p>
            )}
          </div>
        </div>

        <p className="mt-4 text-xs text-[var(--color-ink-3)]">
          Last updated <span className="num">{formatDateTime(project.last_published_at)}</span>
        </p>
      </div>
    </header>
  );
}

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatDateTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

function formatCurrency(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

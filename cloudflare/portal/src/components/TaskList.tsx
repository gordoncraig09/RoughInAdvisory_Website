import clsx from 'clsx';
import type { PortalPhase, PortalTask } from '../lib/portalApi';

/**
 * TaskList — client-visible tasks grouped by phase + task_group.
 *
 * Mirrors the main app's PhasePage layout (ARCH §4.2). Each task shows a
 * checkbox-style indicator (✓ for complete, ○ for not), the task text,
 * optional description, optional published_note from the PM, and a critical
 * badge. Read-only — no click-to-toggle.
 */
export function TaskList({ phases, tasks }: { phases: PortalPhase[]; tasks: PortalTask[] }) {
  if (!tasks.length) {
    return (
      <p className="text-sm text-[var(--color-ink-3)]">
        No client-visible tasks yet. Tasks appear here as your PM marks them client-visible.
      </p>
    );
  }

  // Group by phase, then by task_group inside the phase. Phase order from
  // the phases array; task order from `task_number` (preserved by the server).
  const phaseById = new Map(phases.map((p) => [p.id, p]));
  const byPhase = new Map<string, PortalTask[]>();
  for (const t of tasks) {
    if (!byPhase.has(t.phase_id)) byPhase.set(t.phase_id, []);
    byPhase.get(t.phase_id)!.push(t);
  }

  // Iterate phases in their published order; skip phases with no visible tasks
  const phasesWithTasks = phases.filter((p) => byPhase.has(p.id));

  return (
    <div className="flex flex-col gap-6">
      {phasesWithTasks.map((phase) => {
        const phaseTasks = byPhase.get(phase.id) || [];
        const groupedTasks = groupTasksByGroup(phaseTasks);
        return (
          <section key={phase.id}>
            <h3 className="text-sm font-semibold text-[var(--color-ink)] mb-2">
              <span className="num text-[var(--color-ink-2)]">
                {String(phase.phase_number).padStart(2, '0')}
              </span>
              {' — '}
              {phase.phase_name}
            </h3>
            <div className="flex flex-col gap-3 ml-4">
              {Array.from(groupedTasks.entries()).map(([groupName, tg]) => (
                <div key={groupName || '__ungrouped'}>
                  {groupName && (
                    <p className="label-mono mb-1.5">{groupName}</p>
                  )}
                  <ul className="flex flex-col gap-1.5">
                    {tg.map((t) => (
                      <TaskRow key={t.id} task={t} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {/* Tasks whose phase wasn't returned (shouldn't happen — defensive) */}
      {Array.from(byPhase.entries())
        .filter(([phaseId]) => !phaseById.has(phaseId))
        .flatMap(([, ts]) => ts)
        .map((t) => (
          <TaskRow key={t.id} task={t} />
        ))}
    </div>
  );
}

function TaskRow({ task }: { task: PortalTask }) {
  return (
    <li className="flex items-start gap-3 text-sm">
      <span
        className={clsx(
          'inline-flex items-center justify-center w-5 h-5 rounded border mt-0.5 shrink-0',
          task.is_complete === 1
            ? 'bg-[var(--color-success-soft)] border-[var(--color-success)] text-[var(--color-success)]'
            : 'bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-ink-3)]',
        )}
        aria-label={task.is_complete === 1 ? 'complete' : 'not complete'}
      >
        {task.is_complete === 1 ? '✓' : ''}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline flex-wrap gap-2">
          <span
            className={clsx(
              'text-[var(--color-ink)]',
              task.is_complete === 1 && 'line-through text-[var(--color-ink-3)]',
            )}
          >
            {task.task_text}
          </span>
          {task.is_critical === 1 && (
            <span className="text-[10px] uppercase tracking-wider text-[var(--color-danger)] font-bold">
              critical
            </span>
          )}
          {task.completed_date && task.is_complete === 1 && (
            <span className="num text-xs text-[var(--color-ink-3)]">
              · {formatDate(task.completed_date)}
            </span>
          )}
          {!task.is_complete && task.due_date && (
            <span className="num text-xs text-[var(--color-warning)]">
              · due {formatDate(task.due_date)}
            </span>
          )}
        </div>
        {task.task_description && (
          <p className="text-xs text-[var(--color-ink-2)] mt-0.5">{task.task_description}</p>
        )}
        {task.published_note && (
          <p className="text-xs text-[var(--color-ink)] mt-1 italic border-l-2 border-[var(--color-accent)] pl-2">
            {task.published_note}
          </p>
        )}
      </div>
    </li>
  );
}

function groupTasksByGroup(tasks: PortalTask[]): Map<string, PortalTask[]> {
  // Preserve insertion order so groups appear in the same order tasks were
  // returned (server orders by task_number). Use empty string for ungrouped
  // so they collect under one bucket and render without a label.
  const m = new Map<string, PortalTask[]>();
  for (const t of tasks) {
    const k = t.task_group || '';
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(t);
  }
  return m;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

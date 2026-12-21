import { cn } from '../../lib/cn.js';

const STATE_LABELS = {
  completed: 'Completed',
  current: 'Current stage',
  upcoming: 'Upcoming',
  pending: 'Pending',
};

function nodeClasses(state, isDisplay, isDiagram) {
  if (isDiagram) return 'border-brand-600 bg-surface';
  if (isDisplay) {
    if (state === 'completed') return 'border-display-accent bg-display-accent';
    if (state === 'current') {
      return 'border-display-accent bg-display shadow-[0_0_0_4px_var(--color-display-panel)]';
    }
    return 'border-display-secondary/40 bg-display-panel';
  }
  if (state === 'completed') return 'border-brand-600 bg-brand-600';
  if (state === 'current') return 'border-brand-600 bg-surface shadow-[0_0_0_4px_var(--color-brand-100)]';
  if (state === 'pending') return 'border-border border-dashed bg-surface';
  return 'border-border bg-surface';
}

function segmentClasses(active, isDisplay, isDiagram) {
  if (isDiagram) return 'bg-brand-600';
  if (isDisplay) return active ? 'bg-display-accent' : 'bg-display-panel';
  return active ? 'bg-brand-600' : 'bg-border';
}

function labelClasses(state, isDisplay, isDiagram) {
  if (isDiagram) return 'text-brand-700';
  if (isDisplay) {
    return state === 'upcoming' || state === 'pending' ? 'text-display-secondary/80' : 'text-display-text';
  }
  return state === 'upcoming' || state === 'pending' ? 'text-text-muted' : 'text-text';
}

/**
 * The Flow Rail is an ordered list, not a decorative progress bar. Nodes always
 * pair a shape with a text label, and the current stage carries aria-current.
 *
 * `variant="diagram"` is reserved for the public landing illustration of the
 * OPD day: it keeps labels and order but never implies a live state or progress.
 */
export function FlowRail({
  stages,
  orientation = 'horizontal',
  tone = 'light',
  variant = 'status',
  ariaLabel = 'Patient journey',
  className,
}) {
  const isDisplay = tone === 'display';
  const isDiagram = variant === 'diagram';
  const currentIndex = stages.findIndex((stage) => stage.state === 'current');

  if (orientation === 'vertical') {
    return (
      <ol aria-label={ariaLabel} className={cn('flex flex-col', className)}>
        {stages.map((stage, index) => {
          const state = stage.state || 'upcoming';
          const active = isDiagram || index <= currentIndex || state === 'completed';
          return (
            <li
              key={stage.key || stage.label}
              aria-current={!isDiagram && state === 'current' ? 'step' : undefined}
              className="relative flex min-w-0 gap-3 pb-6 last:pb-0"
            >
              {index < stages.length - 1 ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute left-[6px] top-4 h-[calc(100%-16px)] w-0.5',
                    segmentClasses(active, isDisplay, isDiagram),
                  )}
                />
              ) : null}
              <span
                aria-hidden="true"
                className={cn(
                  'relative z-10 mt-0.5 size-3.5 shrink-0 rounded-full border-2',
                  nodeClasses(state, isDisplay, isDiagram),
                )}
              />
              <span className="min-w-0">
                <span
                  aria-hidden="true"
                  className={cn('block text-label font-semibold', labelClasses(state, isDisplay, isDiagram))}
                >
                  {stage.label}
                </span>
                {stage.timestamp ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'tabular mt-0.5 block text-label',
                      isDisplay ? 'text-display-secondary' : 'text-text-muted',
                    )}
                  >
                    {stage.timestamp}
                  </span>
                ) : null}
                {!isDiagram ? (
                  <span className="sr-only">
                    {stage.label}: {STATE_LABELS[state] || STATE_LABELS.pending}
                    {stage.timestamp ? `, ${stage.timestamp}` : ''}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <ol aria-label={ariaLabel} className={cn('flex w-full items-start', className)}>
      {stages.map((stage, index) => {
        const state = stage.state || 'upcoming';
        const active = isDiagram || index <= currentIndex || state === 'completed';
        return (
          <li
            key={stage.key || stage.label}
            aria-current={!isDiagram && state === 'current' ? 'step' : undefined}
            className="relative flex min-w-0 flex-1 flex-col items-center text-center"
          >
            {index > 0 ? (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute right-1/2 top-[6px] h-0.5 w-full',
                  segmentClasses(active, isDisplay, isDiagram),
                )}
              />
            ) : null}
            <span
              aria-hidden="true"
              className={cn(
                'relative z-10 size-3.5 rounded-full border-2',
                nodeClasses(state, isDisplay, isDiagram),
              )}
            />
            <span
              aria-hidden="true"
              className={cn(
                'mt-2 max-w-full px-0.5 text-label font-semibold leading-4 break-words',
                labelClasses(state, isDisplay, isDiagram),
              )}
            >
              {stage.label}
            </span>
            {stage.timestamp ? (
              <span
                aria-hidden="true"
                className={cn(
                  'tabular mt-0.5 max-w-full break-words px-0.5 text-label',
                  isDisplay ? 'text-display-secondary' : 'text-text-muted',
                )}
              >
                {stage.timestamp}
              </span>
            ) : null}
            {!isDiagram ? (
              <span className="sr-only">
                {stage.label}: {STATE_LABELS[state] || STATE_LABELS.pending}
                {stage.timestamp ? `, ${stage.timestamp}` : ''}
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

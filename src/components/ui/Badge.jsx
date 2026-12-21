import { cn } from '../../lib/cn.js';

const TONES = {
  neutral: 'bg-surface-muted text-text',
  brand: 'bg-brand-100 text-brand-700',
  success: 'bg-success-tint text-success-strong',
  warning: 'bg-warning-tint text-warning-strong',
  danger: 'bg-danger-tint text-danger-strong',
  info: 'bg-info-tint text-info-strong',
};

/** Text plus a shape marker. Colour never carries the state on its own. */
export function Badge({ tone = 'neutral', className, children }) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-sm px-2 py-1 text-label font-semibold',
        TONES[tone] || TONES.neutral,
        className,
      )}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

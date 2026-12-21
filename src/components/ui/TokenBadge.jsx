import { cn } from '../../lib/cn.js';

const SIZES = {
  sm: { label: 'text-label', number: 'text-2xl' },
  md: { label: 'text-label', number: 'text-4xl' },
  lg: { label: 'text-body-sm', number: 'text-6xl' },
};

/** Compact token treatment for app surfaces. The number is always tabular. */
export function TokenBadge({ number, label = 'Token', size = 'sm', tone = 'light', className }) {
  const sizeClasses = SIZES[size] || SIZES.sm;
  return (
    <span
      className={cn(
        'inline-flex flex-col items-start rounded-md border px-3 py-2',
        tone === 'display'
          ? 'border-display-accent/40 bg-display-panel text-display-text'
          : 'border-border bg-surface text-text',
        className,
      )}
    >
      <span className={cn('font-semibold', sizeClasses.label, tone === 'display' ? 'text-display-secondary' : 'text-text-muted')}>
        {label}
      </span>
      <span className={cn('tabular font-bold leading-none', sizeClasses.number)}>{number}</span>
    </span>
  );
}

/** Very large token numeral for the waiting-room display. */
export function TokenNumber({ number, tone = 'display', className }) {
  return (
    <span
      className={cn(
        'tabular block font-bold leading-none',
        tone === 'display' ? 'text-display-text' : 'text-text',
        'text-[88px] sm:text-[112px] xl:text-[160px]',
        className,
      )}
    >
      {number}
    </span>
  );
}

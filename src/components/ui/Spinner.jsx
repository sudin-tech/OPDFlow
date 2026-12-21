import { cn } from '../../lib/cn.js';

/**
 * Loading indicator. The visible spinner is decorative; pass `label` when the
 * spinner is the only status shown so assistive technology gets the state.
 */
export function Spinner({ className, label, size = 'md' }) {
  const dimensions = size === 'sm' ? 'size-3.5 border-2' : 'size-4 border-2';
  const spinner = (
    <span
      aria-hidden="true"
      className={cn('inline-block animate-spin rounded-full border-current border-r-transparent', dimensions, className)}
    />
  );
  if (!label) return spinner;
  return (
    <span role="status" className="inline-flex items-center gap-2">
      {spinner}
      <span className="sr-only">{label}</span>
    </span>
  );
}

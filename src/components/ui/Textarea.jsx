import { cn } from '../../lib/cn.js';

export function Textarea({ className, rows = 4, ...props }) {
  return (
    <textarea
      rows={rows}
      className={cn(
        'min-h-28 w-full resize-y rounded-sm border border-border bg-surface px-3 py-2 text-[16px] text-text placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:bg-surface-muted disabled:text-text-muted md:text-body',
        'aria-invalid:border-danger aria-invalid:focus-visible:outline-danger',
        className,
      )}
      {...props}
    />
  );
}

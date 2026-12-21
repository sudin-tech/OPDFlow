import { cn } from '../../lib/cn.js';

export function Input({ className, type = 'text', ...props }) {
  return (
    // unmistakable-disable UNM-29: callers pair this input with Field/Label htmlFor and id; props are spread here.
    <input
      type={type}
      className={cn(
        'h-11 w-full rounded-sm border border-border bg-surface px-3 text-[16px] text-text placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:bg-surface-muted disabled:text-text-muted md:h-10 md:text-body',
        'aria-invalid:border-danger aria-invalid:focus-visible:outline-danger',
        className,
      )}
      {...props}
    />
  );
}

import { cn } from '../../lib/cn.js';

/** Native select styled like Input. Keeps platform semantics and keyboard support. */
export function NativeSelect({ className, children, ...props }) {
  return (
    <select
      className={cn(
        'h-11 w-full rounded-sm border border-border bg-surface px-3 text-[16px] text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:bg-surface-muted disabled:text-text-muted md:h-10 md:text-body',
        'aria-invalid:border-danger aria-invalid:focus-visible:outline-danger',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

import { cn } from '../../lib/cn.js';

export function Label({ className, children, ...props }) {
  return (
    <label className={cn('text-label font-semibold text-text', className)} {...props}>
      {children}
    </label>
  );
}

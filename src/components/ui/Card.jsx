import { cn } from '../../lib/cn.js';

export function Card({ className, children, ...props }) {
  return (
    <section className={cn('rounded-lg border border-border bg-surface', className)} {...props}>
      {children}
    </section>
  );
}

export function CardHeader({ className, children, ...props }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4', className)} {...props}>
      {children}
    </div>
  );
}

export function CardTitle({ className, children, as: Component = 'h2', ...props }) {
  return (
    <Component className={cn('text-section font-semibold text-text', className)} {...props}>
      {children}
    </Component>
  );
}

export function CardContent({ className, children, ...props }) {
  return (
    <div className={cn('px-5 py-4', className)} {...props}>
      {children}
    </div>
  );
}

export function CardFooter({ className, children, ...props }) {
  return (
    <div className={cn('flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-4', className)} {...props}>
      {children}
    </div>
  );
}

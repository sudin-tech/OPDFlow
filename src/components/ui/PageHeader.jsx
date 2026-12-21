import { cn } from '../../lib/cn.js';

export function PageHeader({ title, context, actions, className, children }) {
  return (
    <header className={cn('flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5', className)}>
      <div className="min-w-0">
        <h1 className="text-title font-semibold text-text">{title}</h1>
        {context ? <p className="mt-1 text-body-sm text-text-muted">{context}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

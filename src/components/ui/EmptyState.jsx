import { cn } from '../../lib/cn.js';

export function EmptyState({ title, description, action, className, variant = 'card' }) {
  const embedded = variant === 'plain';
  return (
    <div
      className={cn(
        'flex flex-col items-start gap-2',
        embedded
          ? 'py-2'
          : 'rounded-lg border border-dashed border-border bg-surface px-5 py-6',
        className,
      )}
    >
      <p className="text-section font-semibold text-text">{title}</p>
      {description ? <p className="max-w-prose text-body-sm text-text-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

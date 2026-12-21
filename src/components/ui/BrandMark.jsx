import { cn } from '../../lib/cn.js';

/** Wordmark with the minimal three-node Flow Rail mark. */
export function BrandMark({ tone = 'light', className, showWordmark = true }) {
  const isDisplay = tone === 'display';
  const line = isDisplay ? 'bg-display-accent' : 'bg-brand-600';
  const node = isDisplay ? 'border-display-accent' : 'border-brand-600';
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span aria-hidden="true" className="inline-flex items-center">
        <span className={cn('size-1.5 rounded-full border-2 bg-transparent', node)} />
        <span className={cn('h-0.5 w-3', line)} />
        <span className={cn('size-1.5 rounded-full border-2 bg-transparent', node)} />
        <span className={cn('h-0.5 w-3', line)} />
        <span className={cn('size-1.5 rounded-full border-2 bg-transparent', node)} />
      </span>
      {showWordmark ? (
        <span className={cn('font-display text-lg font-bold leading-none', isDisplay ? 'text-display-text' : 'text-brand-700')}>
          OPDFlow
        </span>
      ) : null}
    </span>
  );
}

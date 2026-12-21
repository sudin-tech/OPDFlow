import { cn } from '../../lib/cn.js';

export function Skeleton({ className }) {
  return <span aria-hidden="true" className={cn('block rounded-sm bg-surface-muted', className)} />;
}

export function SkeletonText({ lines = 3, className }) {
  return (
    <span className={cn('flex flex-col gap-2', className)} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={cn('h-3.5', index === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </span>
  );
}

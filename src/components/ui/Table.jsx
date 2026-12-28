import { cn } from '../../lib/cn.js';

export function Table({ className, children, caption, ...props }) {
  return (
    <div
      role="region"
      aria-label={caption || 'Data table'}
      tabIndex={0}
      className="w-full overflow-x-auto rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
    >
      <table className={cn('w-full border-collapse text-left text-body-sm', className)} {...props}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        {children}
      </table>
    </div>
  );
}

export function TableHead({ className, children, ...props }) {
  return (
    <thead className={cn('bg-surface-muted', className)} {...props}>
      {children}
    </thead>
  );
}

export function TableBody({ className, ...props }) {
  return <tbody className={cn('divide-y divide-border', className)} {...props} />;
}

export function TableRow({ className, ...props }) {
  return <tr className={cn('h-12', className)} {...props} />;
}

export function TableHeaderCell({ className, children, scope = 'col', ...props }) {
  return (
    <th
      scope={scope}
      className={cn('px-4 py-3 text-label font-semibold text-text-muted', className)}
      {...props}
    >
      {children}
    </th>
  );
}

export function TableCell({ className, children, ...props }) {
  return (
    <td className={cn('px-4 py-3 align-middle text-text', className)} {...props}>
      {children}
    </td>
  );
}

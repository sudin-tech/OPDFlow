import { cn } from '../../lib/cn.js';

function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function Avatar({ name, size = 'md', className }) {
  const dimensions = size === 'sm' ? 'size-7 text-[10px]' : size === 'lg' ? 'size-9 text-label' : 'size-8 text-label';
  return (
    <span
      role="img"
      aria-label={name ? `${name} initials` : 'User initials'}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700',
        dimensions,
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

import { Slot } from '@radix-ui/react-slot';
import { cn } from '../../lib/cn.js';
import { Spinner } from './Spinner.jsx';

const VARIANTS = {
  primary: 'border border-brand-700 bg-brand-700 text-white hover:bg-brand-800 hover:border-brand-800',
  secondary: 'border border-border bg-surface text-text hover:bg-surface-muted',
  ghost: 'border border-transparent bg-transparent text-text hover:bg-surface-muted',
  danger: 'border border-danger bg-danger text-white hover:bg-danger-strong hover:border-danger-strong',
  link: 'border border-transparent bg-transparent text-brand-700 underline underline-offset-2 hover:text-brand-800',
};

const SIZES = {
  sm: 'min-h-11 px-3 text-label md:min-h-8',
  md: 'min-h-11 px-4 text-label md:min-h-10',
  lg: 'min-h-11 px-5 text-body-sm',
};

export function buttonClassName({ variant = 'primary', size = 'md', className } = {}) {
  return cn(
    'inline-flex select-none items-center justify-center gap-2 rounded-md font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60',
    VARIANTS[variant] || VARIANTS.primary,
    SIZES[size] || SIZES.md,
    className,
  );
}

/**
 * Button with explicit variants, sizes, loading and disabled states. Use
 * `asChild` to apply the same treatment to a router link without nesting buttons.
 */
export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className,
  loading = false,
  disabled = false,
  asChild = false,
  type = 'button',
  ...props
}) {
  if (asChild) {
    return (
      <Slot className={buttonClassName({ variant, size, className })} {...props}>
        {children}
      </Slot>
    );
  }
  return (
    <button
      className={buttonClassName({ variant, size, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      type={type}
      {...props}
    >
      {loading ? <Spinner size="sm" /> : null}
      {children}
    </button>
  );
}

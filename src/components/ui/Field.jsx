import { cloneElement, isValidElement } from 'react';
import { cn } from '../../lib/cn.js';
import { Label } from './Label.jsx';

/**
 * Label, helper text and error message wrapper. It connects the child control
 * to descriptions through aria-describedby and marks invalid fields.
 */
export function Field({
  id,
  label,
  required = false,
  helper,
  error,
  children,
  className,
  labelClassName,
}) {
  const helperId = helper ? `${id}-helper` : null;
  const errorId = error ? `${id}-error` : null;
  const describedBy = [helperId, errorId].filter(Boolean).join(' ') || undefined;

  const control = isValidElement(children)
    ? cloneElement(children, {
        id: children.props.id || id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        'aria-required': required || undefined,
      })
    : children;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id} className={labelClassName}>
        {label}
        {required ? <span className="font-normal text-text-muted"> (required)</span> : null}
      </Label>
      {control}
      {helper ? (
        <p id={helperId} className="text-body-sm text-text-muted">
          {helper}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-body-sm font-medium text-danger-strong" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

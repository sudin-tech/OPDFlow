import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn.js';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({ className, children, showClose = true, ...props }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="overlay-surface" />
      <DialogPrimitive.Content
        className={cn(
          'dialog-surface max-h-[calc(100vh-32px)] w-[calc(100vw-32px)] max-w-lg overflow-y-auto rounded-xl border border-border bg-surface p-6 shadow-[var(--shadow-overlay)]',
          className,
        )}
        {...props}
      >
        {children}
        {showClose ? (
          <DialogPrimitive.Close asChild>
            <button
              type="button"
              aria-label="Close dialog"
              className="absolute right-2 top-2 inline-flex size-11 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
            >
              <X aria-hidden="true" className="size-5" />
            </button>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, children, ...props }) {
  return (
    <div className={cn('flex flex-col gap-1.5 pr-10', className)} {...props}>
      {children}
    </div>
  );
}

export function DialogTitle({ className, children, ...props }) {
  return (
    <DialogPrimitive.Title className={cn('text-title font-semibold text-text', className)} {...props}>
      {children}
    </DialogPrimitive.Title>
  );
}

export function DialogDescription({ className, children, ...props }) {
  return (
    <DialogPrimitive.Description className={cn('text-body-sm text-text-muted', className)} {...props}>
      {children}
    </DialogPrimitive.Description>
  );
}

export function DialogFooter({ className, children, ...props }) {
  return (
    <div className={cn('mt-6 flex flex-wrap justify-end gap-2', className)} {...props}>
      {children}
    </div>
  );
}

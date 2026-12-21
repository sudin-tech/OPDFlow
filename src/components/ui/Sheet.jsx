import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn.js';

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

const SIDES = {
  left: 'sheet-surface-left w-[320px] max-w-[calc(100vw-48px)] border-r',
  right: 'sheet-surface-right w-[320px] max-w-[calc(100vw-48px)] border-l',
  bottom: 'sheet-surface-bottom max-h-[85vh] w-full rounded-t-xl border-t',
};

export function SheetContent({ side = 'left', className, title, description, children, showClose = true, ...props }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="overlay-surface" />
      <DialogPrimitive.Content
        className={cn(
          'overflow-y-auto border-border bg-surface p-4 shadow-[var(--shadow-overlay)]',
          SIDES[side] || SIDES.left,
          className,
        )}
        {...props}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <DialogPrimitive.Title className="text-section font-semibold text-text">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="text-body-sm text-text-muted">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>
          {showClose ? (
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                aria-label={`Close ${title.toLowerCase()}`}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-muted hover:text-text"
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </DialogPrimitive.Close>
          ) : null}
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import { cn } from '@/lib/utils';

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogPortal = DialogPrimitive.Portal;
const DialogClose = DialogPrimitive.Close;

// radix gives the focus back to a trigger, and these dialogs have none.
function useDialogFocus(first?: React.RefObject<HTMLElement | null>) {
  const opener = React.useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (event: Event) => {
      opener.current = document.activeElement as HTMLElement | null;
      if (!first?.current) return;
      event.preventDefault();
      first.current.focus();
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      if (document.activeElement !== document.body) return;
      // a tab opens its view when it gets the focus, so the one of the view that is open now takes it.
      const tabs = opener.current?.matches('[role=tab]') ? opener.current.closest('[role=tablist]') : null;
      const open = tabs?.querySelector<HTMLElement>('[role=tab][data-state=active]');
      (open ?? opener.current)?.focus({ preventScroll: true });
    },
  };
}

// --head is the middle of the title, from the top of the dialog.
function CloseButton() {
  const button = React.useRef<HTMLButtonElement>(null);
  useCloseRequest(true, () => button.current?.click());
  return (
    <DialogPrimitive.Close ref={button} aria-label="Close" className="absolute right-3 top-[calc(var(--head,30px)-var(--control)/2)] flex h-control w-control items-center justify-center rounded text-ink-2 hover:bg-line hover:text-ink pointer-coarse:right-2">
      <X size={16} strokeWidth={1.5} aria-hidden="true" />
    </DialogPrimitive.Close>
  );
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    overlayClassName?: string;
    // gets the focus instead of the first control.
    focusFirst?: React.RefObject<HTMLElement | null>;
  }
>(({ className, overlayClassName, focusFirst, children, ...props }, ref) => (
  <DialogPortal>
    <DialogPrimitive.Overlay
      className={cn('fixed inset-0 z-40 grid grid-cols-1 place-items-center overflow-y-auto bg-black/50 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in sm:p-6', overlayClassName)}>
      <DialogPrimitive.Content
        ref={ref}
        {...useDialogFocus(focusFirst)}
        className={cn(
          'relative grid w-full max-w-lg gap-4 border-edge bg-raised p-5 text-ink shadow-lg outline-none',
          'max-sm:min-h-full max-sm:max-w-none max-sm:content-start sm:rounded-lg sm:border',
          className
        )}
        {...props}
      >
        {children}
        <CloseButton />
      </DialogPrimitive.Content>
    </DialogPrimitive.Overlay>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('grid gap-1 pr-8', className)} {...props} />
);
DialogHeader.displayName = 'DialogHeader';

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-wrap justify-end gap-2', className)} {...props} />
);
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('text-lg font-semibold', className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('max-w-prose text-sm text-ink-2', className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};

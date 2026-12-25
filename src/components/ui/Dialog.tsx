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
      className={cn('fixed inset-0 z-40 grid grid-cols-1 overflow-y-auto bg-black/50 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in sm:p-6', overlayClassName)}>
      <DialogPrimitive.Content
        ref={ref}
        {...useDialogFocus(focusFirst)}
        className={cn(
          // margins in the middle leave the start of a dialog in reach that is larger than the window.
          'relative m-auto grid w-full max-w-lg grid-cols-1 gap-4 border-edge bg-raised p-5 text-ink shadow-lg outline-none',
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

const widths = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl', xl: 'sm:max-w-6xl' };

export interface DialogPanelProps extends Omit<React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, 'title'> {
  title: React.ReactNode;
  // what it does, where the title does not say it.
  text?: React.ReactNode;
  width?: keyof typeof widths;
  // one height for content that grows and shrinks.
  tall?: boolean;
  // the last one is the main one.
  actions?: React.ReactNode;
  submit?: () => void;
  // gets the focus instead of the first control.
  focusFirst?: React.RefObject<HTMLElement | null>;
}

// the usual dialog. its title and its actions stay while the content between them scrolls. it fills a small screen, a narrow one stands at its lower edge.
const DialogPanel = ({ title, text, width = 'md', tall, actions, submit, focusFirst, className, children, ...props }: DialogPanelProps) => {
  const parts = <>
    <div className="shrink-0 pb-3 pl-5 pr-14 pt-4 short:py-2">
      <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
      {text && <DialogPrimitive.Description asChild><div className="mt-1 max-w-prose text-ink-2 [overflow-wrap:anywhere]">{text}</div></DialogPrimitive.Description>}
    </div>
    {children && <div className={cn('scroll-edges min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-1 low:flex-none low:overflow-visible', className)}>{children}</div>}
    {actions && <div className="mt-auto flex shrink-0 flex-wrap items-center justify-end gap-2 px-5 pb-5 pt-1 max-sm:pb-3 short:pb-2">{actions}</div>}
  </>;
  const inside = 'flex min-h-0 flex-1 flex-col low:flex-none';
  return (
    <DialogPortal>
      <DialogPrimitive.Overlay className={cn('fixed inset-x-0 bottom-[var(--covered,0px)] top-0 z-40 flex items-center justify-center bg-black/50 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in sm:p-6 sm:short:p-1', width === 'sm' && 'max-sm:items-end')}>
        <DialogPrimitive.Content {...useDialogFocus(focusFirst)} {...text ? {} : { 'aria-describedby': undefined }}
          className={cn('relative flex max-h-full w-full flex-col border-edge bg-raised text-ink shadow-lg outline-none low:overflow-y-auto sm:rounded-lg sm:border',
            'max-sm:pb-[env(safe-area-inset-bottom,0px)] [--head:26px] short:[--head:18px]', width === 'sm' ? 'max-sm:border-t'
              : 'max-sm:h-full max-sm:pt-[env(safe-area-inset-top,0px)] max-sm:[--head:calc(env(safe-area-inset-top,0px)+26px)]', widths[width], tall && 'sm:h-[min(100%,680px)]')} {...props}>
          {submit
            ? <form className={inside} onSubmit={event => {
              event.preventDefault();
              // a form in a dialog above this one is a child for react.
              if (event.target === event.currentTarget) submit();
            }}>{parts}</form>
            : <div className={inside}>{parts}</div>}
          <CloseButton />
        </DialogPrimitive.Content>
      </DialogPrimitive.Overlay>
    </DialogPortal>
  );
};

export {
  Dialog,
  DialogPanel,
  DialogPortal,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};

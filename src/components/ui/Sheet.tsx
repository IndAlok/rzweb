import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowLeft, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import { NoticePlace } from './Notices';

const button = 'grid h-11 w-11 shrink-0 place-items-center rounded text-ink-2 hover:bg-line hover:text-ink';

export function SheetHead({ title, back, close }: { title: ReactNode; back?: () => void; close: () => void }) {
  return (
    <div className="flex h-12 shrink-0 items-center border-b border-rule px-0.5">
      {back ? <button type="button" aria-label="Back" className={button} onClick={back}><ArrowLeft size={18} strokeWidth={1.5} aria-hidden="true" /></button> : <span className="w-3" />}
      <div className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</div>
      <button type="button" aria-label="Close" className={button} onClick={close}><X size={18} strokeWidth={1.5} aria-hidden="true" /></button>
    </div>
  );
}

// a dialog that comes up from the lower edge of a small screen.
export function Sheet({ title, open, close, children }: { title: string; open: boolean; close: () => void; children: ReactNode }) {
  useCloseRequest(open, close);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={next => { if (!next) close(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 animate-fade-in bg-black/50" />
        <DialogPrimitive.Content aria-describedby={undefined} className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex max-h-[85%] animate-sheet flex-col rounded-t-lg border-t border-edge bg-raised text-ink shadow-md outline-none"
          onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}>
          <SheetHead title={<DialogPrimitive.Title className="truncate">{title}</DialogPrimitive.Title>} close={close} />
          <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
          <NoticePlace />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

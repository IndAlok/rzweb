import { X } from 'lucide-react';
import { useMessages, toast, type Notice } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Busy } from './Busy';
import { Button } from './Button';

const shownAtOnce = 2;

function Entry({ notice }: { notice: Notice }) {
  const { id, kind, title, description, action } = notice;
  return (
    <li data-notice={kind} role={kind === 'plain' ? 'status' : 'alert'}
      className="pointer-events-auto grid grid-cols-[1fr_auto] gap-x-3 rounded-lg border border-edge bg-raised py-2 pl-3 pr-2 shadow-md">
      <div className="min-w-0 py-0.5 [overflow-wrap:anywhere]">
        <p className={cn('font-semibold', kind === 'error' && 'text-danger')}>{title}</p>
        {description && <div className="max-h-40 overflow-y-auto whitespace-pre-line text-ink-2">{description}</div>}
      </div>
      <div className="flex gap-1">
        {action && <Button size="sm" variant="outline" onClick={() => { toast.dismiss(id); action.onClick(); }}>{action.label}</Button>}
        <Button size="icon-sm" variant="ghost" aria-label="Close message" onClick={() => toast.dismiss(id)}><X size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
      </div>
    </li>
  );
}

// what went wrong or can be taken back. the newest ones, the older follow when these are closed.
export function Notices() {
  const notices = useMessages(state => state.notices);
  const more = notices.length - shownAtOnce;
  return (
    <ul aria-label="Messages" className="pointer-events-none fixed bottom-8 right-2 z-50 grid w-[min(420px,calc(100%-16px))] gap-2 max-sm:bottom-[calc(72px+env(safe-area-inset-bottom,0px))] max-sm:short:bottom-2">
      {more > 0 && (
        <li className="pointer-events-auto flex items-center justify-end gap-2 text-xs text-ink-2">
          {more} more
          <Button size="sm" variant="outline" className="bg-raised" onClick={() => toast.dismiss()}>Close all</Button>
        </li>
      )}
      {notices.slice(-shownAtOnce).map(notice => <Entry key={notice.id} notice={notice} />)}
    </ul>
  );
}

// the last thing that worked, for the status line.
export function LastMessage({ className }: { className?: string }) {
  const message = useMessages(state => state.message);
  return (
    <span role="status" className={cn('flex min-w-0 items-center gap-2 truncate', className)}>
      {message?.busy && <Busy />}
      {message && <span className="truncate">{message.text}</span>}
    </span>
  );
}

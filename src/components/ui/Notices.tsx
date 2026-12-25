import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useOverflow } from '@/hooks/useOverflow';
import { holdNotices, useMessages, toast, type Notice } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Busy } from './Busy';
import { Button } from './Button';

const shownAtOnce = 2;

function Entry({ notice, newest }: { notice: Notice; newest: boolean }) {
  const { id, kind, title, description, action } = notice;
  const first = newest ? '' : undefined;
  return (
    <li data-notice={kind} className="pointer-events-auto rounded-lg border border-edge bg-raised py-2 pl-3 pr-2 shadow-md"
      onKeyDown={event => { if (event.key === 'Escape') toast.dismiss(id); }}>
      <div role={kind === 'plain' ? undefined : 'alert'} className="grid grid-cols-[1fr_auto] gap-x-3">
        <div className="min-w-0 py-0.5 [overflow-wrap:anywhere]">
          <p className={cn('font-semibold', kind === 'error' && 'text-danger')}>{title}</p>
          {description && <div className="max-h-40 overflow-y-auto whitespace-pre-line text-ink-2">{description}</div>}
        </div>
        <div className="flex gap-1">
          {action && <Button data-first={first} size="sm" variant="outline" onClick={() => { toast.dismiss(id); action.onClick(); }}>{action.label}</Button>}
          <Button data-first={first} size="icon-sm" variant="ghost" aria-label="Close message" onClick={() => toast.dismiss(id)}><X size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
        </div>
      </div>
    </li>
  );
}

// what went wrong or can be taken back. the newest ones, the older follow when these are closed.
export function Notices() {
  const notices = useMessages(state => state.notices);
  const offer = useMessages(state => state.notices.find(({ id }) => id === state.offer));
  const list = useRef<HTMLUListElement>(null);
  // where the keyboard was before it came here, and whether it is here.
  const before = useRef<HTMLElement | null>(null);
  const inside = useRef(false);
  const some = notices.length > 0;
  useEffect(() => {
    const look = ({ target }: FocusEvent) => {
      inside.current = list.current!.contains(target as Node);
      if (!inside.current) before.current = target as HTMLElement;
    };
    document.addEventListener('focusin', look);
    return () => document.removeEventListener('focusin', look);
  }, []);
  useEffect(() => {
    if (!some) return;
    const look = ({ target }: Event) => holdNotices([target, document.activeElement].some(node => list.current!.contains(node as Node)));
    document.addEventListener('pointermove', look);
    document.addEventListener('focusin', look);
    return () => {
      document.removeEventListener('pointermove', look);
      document.removeEventListener('focusin', look);
      holdNotices(false);
    };
  }, [some]);
  // a closed one takes the focus with it.
  useLayoutEffect(() => {
    if (!inside.current || document.activeElement !== document.body) return;
    const left = list.current!.querySelectorAll<HTMLElement>('[aria-label="Close message"]');
    (left[left.length - 1] ?? before.current)?.focus({ preventScroll: true });
  }, [notices]);

  const more = notices.length - shownAtOnce;
  return <>
    <p aria-live="polite" aria-atomic="true" className="sr-only">{offer && <span key={offer.id}>{offer.title}. {offer.description}</span>}</p>
    <ul ref={list} aria-label="Messages" data-pane={some ? '' : undefined}
      className="pointer-events-none fixed bottom-8 right-2 z-50 grid w-[min(420px,calc(100%-16px))] gap-2 max-sm:bottom-[calc(72px+env(safe-area-inset-bottom,0px))] max-sm:short:bottom-2">
      {more > 0 && (
        <li className="pointer-events-auto flex items-center justify-end gap-2 text-xs text-ink-2">
          {more} more
          <Button size="sm" variant="outline" className="bg-raised" onClick={() => toast.dismiss()}>Close all</Button>
        </li>
      )}
      {notices.slice(-shownAtOnce).map((notice, i, shown) => <Entry key={notice.id} notice={notice} newest={i === shown.length - 1} />)}
    </ul>
  </>;
}

// the last thing that worked, for the status line, where one that does not fit shows above it instead. in a box of its own it wraps. unseen, it is only said.
export function LastMessage({ look }: { look: 'line' | 'box' | 'unseen' }) {
  const message = useMessages(state => state.message);
  const line = useRef<HTMLSpanElement>(null);
  const cut = useOverflow(line, message);
  // webkit gives a reader no text from a span inside a row, so the words are right in the region.
  // orca 50 is silent about role status, so it is only a live region.
  return <>
    {message?.busy && look === 'line' && <Busy />}
    <span ref={line} aria-live="polite" aria-atomic="true" className={{
      line: cn('min-w-0 truncate', cut && 'opacity-0'), unseen: 'sr-only',
      // it goes by itself, so what lies below can be used meanwhile.
      box: 'pointer-events-none absolute inset-x-0 bottom-full z-20 border-rule bg-raised px-3 [overflow-wrap:anywhere] [&:not(:empty)]:border-t [&:not(:empty)]:py-2',
    }[look]}>{message?.text}</span>
    {message && cut && look === 'line' && (
      <span aria-hidden="true" data-whole="" className="pointer-events-none absolute bottom-full left-0 z-20 max-w-[min(640px,100vw)] whitespace-normal border border-b-0 border-edge bg-raised px-3 py-1.5 text-ink [overflow-wrap:anywhere]">{message.text}</span>
    )}
  </>;
}

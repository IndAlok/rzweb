import { X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { useOverflow } from '@/hooks/useOverflow';
import { covering } from '@/lib/panes';
import { holdNotices, noticesAt, openPlace, useMessages, toast, type Notice } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Busy } from './Busy';
import { Button } from './Button';

const shownAtOnce = 2;

const listOf = (target: EventTarget | null) => target instanceof Element && target.closest('[data-notices]');

function Entry({ notice, newest }: { notice: Notice; newest: boolean }) {
  const { id, kind, title, description, action } = notice;
  const first = newest ? '' : undefined;
  return (
    <li data-notice={kind} className="border-b border-rule/60 py-1 pl-3 pr-1.5 last:border-0"
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        toast.dismiss(id);
      }}>
      <div role={kind === 'plain' ? undefined : 'alert'} className="flex items-start gap-3">
        <div className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">
          <p className={cn('font-semibold', kind === 'error' && 'text-danger')}>{title}</p>
          {description && <div className="whitespace-pre-line text-ink-2">{description}</div>}
        </div>
        <div className="flex gap-1">
          {action && <Button type="button" data-first={first} size="sm" variant="outline" onClick={() => { toast.dismiss(id); action.onClick(); }}>{action.label}</Button>}
          <Button type="button" data-first={first} size="icon-sm" variant="ghost" aria-label="Close message" title={newest ? 'Close message (Esc)' : undefined} onClick={() => toast.dismiss(id)}><X size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
        </div>
      </div>
    </li>
  );
}

// what went wrong or can be taken back, in a place of its own, so it covers nothing. the newest ones, the older follow when these are closed.
export function NoticePlace({ className }: { className?: string }) {
  const place = useId();
  const notices = noticesAt(useMessages(), place);
  useLayoutEffect(() => openPlace(place), [place]);
  const some = notices.length > 0;
  const more = notices.length - shownAtOnce;
  return (
    <ul data-notices="" aria-label="Messages" data-pane={some ? '' : undefined}
      className={cn('max-h-[40vh] shrink-0 overflow-y-auto border-edge bg-raised text-ink', some && 'border-t', className)}>
      {more > 0 && (
        <li className="flex items-center justify-end gap-2 border-b border-rule/60 py-1 pl-3 pr-1.5 text-xs text-ink-2">
          {more} more
          <Button type="button" size="sm" variant="outline" onClick={() => notices.forEach(({ id }) => toast.dismiss(id))}>Close all</Button>
        </li>
      )}
      {notices.slice(-shownAtOnce).map((notice, i, shown) => <Entry key={notice.id} notice={notice} newest={i === shown.length - 1} />)}
    </ul>
  );
}

// what the places have in common: a reader hears the newest one, the keyboard finds its way back, and escape closes one from everywhere.
export function Notices() {
  const notices = useMessages(state => state.notices);
  const offer = useMessages(state => state.notices.find(({ id }) => id === state.offer));
  // where the keyboard was before it came here, and whether it is here.
  const before = useRef<HTMLElement | null>(null);
  const inside = useRef(false);
  const some = notices.length > 0;
  useEffect(() => {
    const look = ({ target }: FocusEvent) => {
      inside.current = !!listOf(target);
      if (!inside.current) before.current = target as HTMLElement;
    };
    // after everything else that this key closes, and before a view goes a step back with it.
    const close = (event: KeyboardEvent) => {
      const { notices } = useMessages.getState();
      const last = notices[notices.length - 1];
      if (event.key !== 'Escape' || event.defaultPrevented || !last || covering()) return;
      event.preventDefault();
      toast.dismiss(last.id);
    };
    document.addEventListener('focusin', look);
    window.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('focusin', look);
      window.removeEventListener('keydown', close);
    };
  }, []);
  useEffect(() => {
    if (!some) return;
    const look = ({ target }: Event) => holdNotices([target, document.activeElement].some(listOf));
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
    const left = document.querySelectorAll<HTMLElement>('[data-notices] [aria-label="Close message"]');
    (left[left.length - 1] ?? before.current)?.focus({ preventScroll: true });
  }, [notices]);
  return <p aria-live="polite" aria-atomic="true" className="sr-only">{offer && <span key={offer.id}>{offer.title}. {offer.description}</span>}</p>;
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

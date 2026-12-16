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

export function NoticePlace({ className }: { className?: string }) {
  const place = useId();
  const state = useMessages();
  const notices = noticesAt(state, place);
  const text = state.above && state.places[0] === place && state.message?.text;
  useLayoutEffect(() => openPlace(place), [place]);
  const some = notices.length > 0;
  const more = notices.length - shownAtOnce;
  return (
    <ul data-notices="" aria-label="Messages" data-pane={some ? '' : undefined}
      className={cn('max-h-[40vh] shrink-0 overflow-y-auto border-edge bg-raised text-ink', (some || text) && 'border-t', className)}>
      {text && <li aria-hidden="true" data-whole="" className="border-b border-rule/60 px-3 py-1.5 last:border-0 [overflow-wrap:anywhere]">{text}</li>}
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

export function Notices() {
  const notices = useMessages(state => state.notices);
  const offer = useMessages(state => state.notices.find(({ id }) => id === state.offer));
  const before = useRef<HTMLElement | null>(null);
  const inside = useRef(false);
  const some = notices.length > 0;
  useEffect(() => {
    const look = ({ target }: FocusEvent) => {
      inside.current = !!listOf(target);
      if (!inside.current) before.current = target as HTMLElement;
    };
    // escape first closes everything else, then a notice, before a view goes back.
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
  // a closed notice takes focus with it.
  useLayoutEffect(() => {
    if (!inside.current || document.activeElement !== document.body) return;
    const left = document.querySelectorAll<HTMLElement>('[data-notices] [aria-label="Close message"]');
    (left[left.length - 1] ?? before.current)?.focus({ preventScroll: true });
  }, [notices]);
  return <p aria-live="polite" aria-atomic="true" className="sr-only">{offer && <span key={offer.id}>{offer.title}. {offer.description}</span>}</p>;
}

export function LastMessage({ above }: { above?: boolean }) {
  const message = useMessages(state => state.message);
  const line = useRef<HTMLSpanElement>(null);
  const cut = useOverflow(line, message) || !!above;
  useLayoutEffect(() => {
    useMessages.setState({ above: cut });
    return () => useMessages.setState({ above: false });
  }, [cut]);
  // webkit reads no text from a span inside a row, so the words sit in the region.
  // orca 50 is silent about role status, so it is only a live region.
  return <>
    {message?.busy && !above && <Busy />}
    <span ref={line} aria-live="polite" aria-atomic="true" className={above ? 'sr-only' : cn('min-w-0 truncate', cut && 'opacity-0')}>{message?.text}</span>
  </>;
}

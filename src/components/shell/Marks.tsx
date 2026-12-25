import { ChevronRight, Ellipsis } from 'lucide-react';
import { memo, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ProjectNotes } from '@/components/file/ProjectNotes';
import { Button, ContextMenu, contextMenuAt, type ContextMenuState } from '@/components/ui';
import { useKeptFocus, type Bookmark } from '@/hooks';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { latinKey } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import { visibleText } from '@/lib/visibleText';

interface MarksProps {
  id: string;
  marks: readonly Bookmark[];
  // the one of the address on screen.
  current?: Bookmark;
  temporary: boolean;
  open: boolean;
  onToggle: () => void;
  onOpen: (address: Address) => void;
  onShowInHex: (address: Address) => void;
  onRename: (mark: Bookmark) => void;
  onRemove: (mark: Bookmark) => void;
  copy: (text: string) => void;
}

const MOST = 200;

// the bookmarks and the notes of the project, below the function list.
export const Marks = memo(function Marks({ id, marks, current, temporary, open, onToggle, onOpen, onShowInHex, onRename, onRemove, copy }: MarksProps) {
  const [most, setMost] = useState(MOST);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  // the row that the tab key reaches.
  const [used, setUsed] = useState(0);
  const part = useRef<HTMLElement>(null);
  const body = useId();
  // a removed row takes the focus with it.
  useKeptFocus(part, String(marks.length));
  const rows = marks.slice(0, most);
  const stop = Math.min(used, rows.length - 1);

  const show = (event: MouseEvent<HTMLElement>, mark: Bookmark) => setMenu(contextMenuAt(event, mark.name, [
    { label: 'Open', run: () => onOpen(mark.address) },
    { label: 'Show in hex', run: () => onShowInHex(mark.address) },
    { label: 'Copy address', run: () => copy(address64(mark.address)!) },
    null,
    { label: 'Rename', keys: 'N', run: () => onRename(mark) },
    { label: 'Remove bookmark', keys: 'Del', run: () => onRemove(mark) },
  ]));
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const steps: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 };
    if (Object.prototype.hasOwnProperty.call(steps, event.key)) {
      const next = Math.max(0, Math.min(rows.length - 1, steps[event.key]));
      part.current!.querySelectorAll<HTMLElement>('[data-open]')[next].focus();
    } else if (event.key === 'Delete') onRemove(rows[index]);
    else if (latinKey(event.nativeEvent) === 'n') onRename(rows[index]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <section ref={part} aria-label="Bookmarks and notes" tabIndex={-1} className={cn('flex shrink-0 flex-col border-t border-rule bg-sheet outline-none', open && 'max-h-[45%]')}>
      <h2 className="shrink-0">
        <button type="button" aria-expanded={open} aria-controls={open ? body : undefined} onClick={onToggle}
          className="flex h-7 w-full items-center gap-1 pl-1.5 pr-3 text-left font-semibold hover:bg-line focus-visible:-outline-offset-2 pointer-coarse:h-11">
          <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" className={cn('shrink-0', open && 'rotate-90')} />
          <span className="min-w-0 flex-1 truncate">Bookmarks and notes</span>
          {marks.length > 0 && <span className="font-normal tabular-nums text-ink-3">{marks.length.toLocaleString()}</span>}
        </button>
      </h2>
      {open && (
        <div id={body} className="min-h-0 overflow-y-auto overscroll-contain">
          {rows.length ? (
            // safari takes a list without bullets for no list.
            <ul role="list" aria-label="Bookmarks" className="font-mono text-[length:var(--list-size)]">
              {rows.map((mark, index) => {
                const { name, address } = mark;
                const here = mark === current;
                return (
                  <li key={String(address)} className="group flex h-row items-center hover:bg-line focus-within:bg-line" onContextMenu={event => show(event, mark)}>
                    <button type="button" data-open="" tabIndex={index === stop ? 0 : -1} aria-current={here || undefined} title={name}
                      onFocus={() => setUsed(index)} onClick={() => onOpen(address)} onKeyDown={event => onKeyDown(event, index)}
                      className="flex h-full min-w-0 flex-1 items-center gap-2.5 px-3 text-left focus-visible:-outline-offset-2">
                      <span className="shrink-0 text-ink-3">{formatAddressShort(address).slice(2)}</span>
                      <span className={cn('min-w-0 flex-1 truncate', here && 'font-semibold')}>{visibleText(name)}</span>
                    </button>
                    <button type="button" tabIndex={-1} aria-label={`More for ${name}`} title="More" onClick={event => show(event, mark)}
                      className="hidden h-full w-8 shrink-0 place-items-center text-ink-2 hover:text-ink group-focus-within:grid group-hover:grid pointer-coarse:grid pointer-coarse:w-11">
                      <Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="px-3 py-1 text-ink-2">No address has a bookmark yet.</p>}
          {marks.length > most && <Button variant="link" size="sm" className="ml-3" onClick={() => setMost(most + MOST)}>Show {Math.min(MOST, marks.length - most)} more</Button>}
          <div className="px-3 pb-3 pt-2"><ProjectNotes key={id} contextId={id} temporary={temporary} /></div>
        </div>
      )}
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </section>
  );
});

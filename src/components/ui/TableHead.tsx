import { ChevronDown, ChevronUp } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { isNumeric, type Sort } from '@/lib/rizin/tableData';
import { cn } from '@/lib/utils';
import { ContextMenu, contextMenuAt, type ContextMenuState } from './Menu';
import { CELL_ROOM, type DataColumn } from './tableLayout';

interface TableHeadProps<T> {
  columns: DataColumn<T>[];
  sort: Sort | null;
  onSort: (sort: Sort | null) => void;
  // the width of a column in characters. null fits it to its values.
  onWidth: (column: number, width: number | null) => void;
  onReset: () => void;
  // to the rows.
  leave: () => void;
}

const STEP = 2;

// how wide a column is now, and one character in it.
function measure(cell: HTMLElement) {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;width:100ch';
  cell.append(probe);
  const character = probe.offsetWidth / 100;
  probe.remove();
  return { width: cell.offsetWidth - CELL_ROOM, character };
}

export function TableHead<T>({ columns, sort, onSort, onWidth, onReset, leave }: TableHeadProps<T>) {
  const [stop, setStop] = useState(0);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const row = useRef<HTMLTableRowElement>(null);
  const drag = useRef<{ x: number; width: number; character: number } | null>(null);
  const cells = () => row.current!.children as HTMLCollectionOf<HTMLElement>;
  const widen = (column: number, by: number) => {
    const { width, character } = measure(cells()[column]);
    onWidth(column, Math.round(width / character) + by);
  };
  const next = (column: number) => onSort(sort?.column !== column ? { column, descending: false } : sort.descending ? null : { column, descending: true });

  const openMenu = (event: MouseEvent<HTMLElement>, column: number) => {
    const chosen = sort?.column === column ? sort : null;
    setMenu(contextMenuAt(event, columns[column].title, [
      { label: 'Sort ascending', run: () => onSort({ column, descending: false }), checked: chosen?.descending === false, choice: true },
      { label: 'Sort descending', run: () => onSort({ column, descending: true }), checked: chosen?.descending === true, choice: true },
      { label: 'Original order', run: () => onSort(null), checked: !sort, choice: true },
      null,
      { label: 'Fit width', hint: 'Double click', run: () => onWidth(column, null) },
      { label: 'Wider', keys: 'Shift+Right', run: () => widen(column, 2 * STEP) },
      { label: 'Narrower', keys: 'Shift+Left', run: () => widen(column, -2 * STEP) },
      { label: 'Usual widths', run: onReset },
    ]));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, column: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const to = { ArrowLeft: column - 1, ArrowRight: column + 1, Home: 0, End: columns.length - 1 }[event.key];
    if (event.key === 'ArrowDown') leave();
    else if (to === undefined) return;
    else if (event.shiftKey) widen(column, to > column ? STEP : -STEP);
    else {
      const at = Math.max(0, Math.min(columns.length - 1, to));
      setStop(at);
      cells()[at].querySelector<HTMLElement>('[data-sort]')?.focus();
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, ...measure(event.currentTarget.parentElement!) };
  };
  const moveDrag = (event: PointerEvent<HTMLElement>, column: number) => {
    const from = drag.current;
    if (from) onWidth(column, (from.width + event.clientX - from.x) / from.character);
  };

  return (
    <thead role="rowgroup" className="sticky top-0 z-10 block w-full min-w-[var(--table)] border-b border-rule bg-sheet text-ink-3 [grid-template-columns:inherit]">
      <tr ref={row} role="row" aria-rowindex={1} className="group/head grid h-control [grid-template-columns:inherit] pl-0.5">
        {columns.map((column, i) => {
          const { title } = column;
          const order = sort?.column === i ? sort.descending ? 'descending' : 'ascending' : 'none';
          const Mark = order === 'descending' ? ChevronDown : ChevronUp;
          return (
            <th key={title} role="columnheader" scope="col" aria-sort={order} className="relative block font-normal" onContextMenu={event => openMenu(event, i)}>
              <button type="button" data-sort="" tabIndex={i === stop ? 0 : -1} onFocus={() => setStop(i)} onClick={() => next(i)} onKeyDown={event => onKeyDown(event, i)}
                className={cn('flex h-full w-full items-center gap-0.5 px-1.5 text-left font-sans text-xs hover:text-ink focus-visible:-outline-offset-2', order !== 'none' && 'text-ink', isNumeric(column) && column.kind === 'number' && 'justify-end')}>
                <span className="truncate">{title}</span>{order !== 'none' && <Mark size={12} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />}
              </button>
              <span aria-hidden="true" data-resize="" title="Drag to change the width. Double click fits it." className={cn('absolute top-0 z-10 h-full w-2 cursor-col-resize touch-none after:absolute after:inset-y-1 after:left-[3px] after:w-px group-hover/head:after:bg-edge hover:after:bg-ink pointer-coarse:hidden', i < columns.length - 1 ? '-right-1' : 'right-0')}
                onPointerDown={event => startDrag(event)} onPointerMove={event => moveDrag(event, i)}
                onPointerUp={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }} onDoubleClick={() => onWidth(i, null)} />
            </th>
          );
        })}
        <th role="columnheader" scope="col" className="block"><span className="sr-only">More</span></th>
      </tr>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </thead>
  );
}

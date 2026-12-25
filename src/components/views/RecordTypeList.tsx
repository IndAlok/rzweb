import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { tables, type Table } from '@/lib/rizin/records';
import { cn } from '@/lib/utils';
import { recordGroups } from './recordTypes';

// the cursor rests before the engine is asked for a table.
const REST = 250;
const order = recordGroups.flatMap(([, types]) => types);

export function RecordTypeList({ value, onChange }: { value: Table; onChange: (table: Table) => void }) {
  const [marked, setMarked] = useState(value);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const typed = useRef({ text: '', at: 0 });
  const id = useId();

  useEffect(() => {
    clearTimeout(rest.current);
    setMarked(value);
  }, [value]);
  useEffect(() => () => clearTimeout(rest.current), []);
  useEffect(() => { document.getElementById(id + marked)?.scrollIntoView({ block: 'nearest' }); }, [id, marked]);

  const choose = (table: Table, now = false) => {
    clearTimeout(rest.current);
    setMarked(table);
    if (now) onChange(table);
    else rest.current = setTimeout(() => onChange(table), REST);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const at = order.indexOf(marked);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 10, PageUp: at - 10, Home: 0, End: order.length - 1 }[event.key];
    if (to !== undefined) choose(order[Math.max(0, Math.min(order.length - 1, to))]);
    else if (event.key === 'Enter' || event.key === ' ') choose(marked, true);
    else if (event.key.length === 1) {
      const now = Date.now();
      const text = (now - typed.current.at < 600 ? typed.current.text : '') + event.key.toLowerCase();
      typed.current = { text, at: now };
      const from = text.length > 1 ? at : at + 1;
      const found = order.map((_, i) => order[(from + i) % order.length]).find(table => tables[table].toLowerCase().startsWith(text));
      if (found) choose(found);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div role="listbox" tabIndex={0} aria-label="Record type" aria-activedescendant={id + marked} onKeyDown={onKeyDown}
      className="pane w-[168px] shrink-0 select-none overflow-y-auto overscroll-contain border-r border-rule bg-sheet pb-2 outline-none">
      {recordGroups.map(([name, types]) => (
        <div key={name} role="group" aria-label={name}>
          <div aria-hidden="true" className="px-2 pb-0.5 pt-2 text-xs text-ink-3">{name}</div>
          {types.map(table => (
            <div key={table} id={id + table} role="option" aria-selected={table === marked} data-table={table} title={table} onClick={() => choose(table, true)}
              className={cn('flex h-row cursor-default items-center px-2', table === marked ? 'block-cursor' : 'hover:bg-line')}>
              <span className="truncate">{tables[table]}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

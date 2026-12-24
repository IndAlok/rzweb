import { EllipsisVertical } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { Button, Input, MenuButton, Select, type MenuItem } from '@/components/ui';
import { useWiderThan } from '@/hooks';

interface GraphHeadProps {
  // the name of the function, or the choices of a graph of calls.
  lead: ReactNode;
  share: ReactNode;
  query: string;
  onQuery: (query: string) => void;
  // how many blocks each part has that is not connected to the others.
  sizes: number[];
  group: string;
  onGroup: (group: string) => void;
  list: boolean;
  // why there is no diagram.
  blocked?: string;
  onList: () => void;
  exports: MenuItem[];
  // what is needed less often.
  more: MenuItem[];
  // there is nothing to choose from.
  bare: boolean;
}

// a narrower pane has more of it in the menu.
const ROOM = 640;

// which part of a graph is shown, and as what.
export function GraphHead({ lead, share, query, onQuery, sizes, group, onGroup, list, blocked, onList, exports, more, bare }: GraphHeadProps) {
  const row = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(row, ROOM);
  const parts = [{ value: '', label: `All components (${sizes.length})` }, ...sizes.map((size, i) => ({ value: String(i), label: `Component ${i + 1} (${size})` }))];
  const entries: MenuItem[] = [
    ...more,
    ...!wide && sizes.length > 1 ? [{ label: 'Connected component', items: () => parts.map(({ value, label }) => ({ label, choice: true, checked: group === value, run: () => onGroup(value) })) }] : [],
    ...wide ? [] : [{ label: 'Export', items: () => exports }],
  ];
  return (
    <div ref={row} className="flex min-h-[calc(var(--control)+7px)] shrink-0 flex-wrap items-center gap-1 border-b border-rule py-[3px] pl-3 pr-1">
      <span className="mr-auto flex min-w-0 items-center">
        {lead}
        <span role="status" className="mx-3 shrink-0 tabular-nums text-ink-3">{share}</span>
      </span>
      {!bare && <span className="flex min-w-0 flex-[1_1_300px] items-center justify-end gap-x-1 max-sm:-ml-2">
        <Input type="search" aria-label="Filter graph nodes" placeholder={wide ? 'Name, address or instruction' : 'Filter'} className="sm min-w-0 max-w-64 flex-1 max-sm:max-w-none" value={query} onChange={event => onQuery(event.target.value)} />
        {wide && sizes.length > 1 && (
          <Select aria-label="Connected component" className="sm max-w-44" value={group} onChange={event => onGroup(event.target.value)}>
            {parts.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </Select>
        )}
        <Button variant="ghost" size="sm" className="px-2" disabled={blocked !== undefined} title={blocked} onClick={onList}>{list ? 'Diagram' : 'List and paths'}</Button>
        {wide && <MenuButton label="Export" entries={() => exports}>
          {props => <Button {...props} variant="ghost" size="sm" className="px-2">Export</Button>}
        </MenuButton>}
        {entries.length > 0 && <MenuButton label="Graph" entries={() => entries}>
          {props => <Button {...props} variant="ghost" size="icon-sm" aria-label="More for the graph" title="More"><EllipsisVertical size={16} strokeWidth={1.5} aria-hidden="true" /></Button>}
        </MenuButton>}
      </span>}
    </div>
  );
}

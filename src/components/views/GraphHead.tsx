import { EllipsisVertical } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { MenuButton, type MenuItem } from '@/components/ui';
import { useWiderThan } from '@/hooks';
import { cn } from '@/lib/utils';
import { headLine, headSign, headWord } from './headLook';

interface GraphHeadProps {
  // the name of the function, or the choices of a graph of calls.
  lead: ReactNode;
  calls: boolean;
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
  onCollapse?: () => void;
  exports: MenuItem[];
  // what is needed less often.
  more: MenuItem[];
  // there is nothing to choose from.
  bare: boolean;
}

// a narrower pane has more of it in the menu.
const WIDE = 640;

// which part of a graph is shown, and as what. the controls have a line of their own when one is too short.
export function GraphHead({ lead, calls, share, query, onQuery, sizes, group, onGroup, list, blocked, onList, onCollapse, exports, more, bare }: GraphHeadProps) {
  const row = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(row, WIDE);
  const several = sizes.length > 1;
  const single = useWiderThan(row, (calls ? 1000 : WIDE) + (several ? 180 : 0));
  const parts = [{ value: '', label: `All components (${sizes.length})` }, ...sizes.map((size, i) => ({ value: String(i), label: `Component ${i + 1} (${size})` }))];
  const entries: MenuItem[] = [
    ...more,
    ...!wide && onCollapse ? [{ label: 'Collapse all', run: onCollapse }] : [],
    ...!wide && several ? [{ label: 'Connected component', items: () => parts.map(({ value, label }) => ({ label, choice: true, checked: group === value, run: () => onGroup(value) })) }] : [],
    ...wide ? [] : [{ label: 'Export', items: () => exports }],
  ];
  const menu = !bare && entries.length > 0 && <MenuButton label="Graph" entries={() => entries}>
    {props => <button type="button" {...props} aria-label="More for the graph" title="More" className={headSign}><EllipsisVertical size={16} strokeWidth={1.5} aria-hidden="true" /></button>}
  </MenuButton>;
  return (
    <div ref={row} data-graph-head="" className={single ? cn(headLine, 'pl-3') : 'shrink-0'}>
      <div className={single ? 'contents' : cn(headLine, 'pl-3')}>
        {lead}
        <span role="status" className="ml-3 mr-auto shrink-0 pr-3 tabular-nums text-ink-3">{share}</span>
        {!single && menu}
      </div>
      {!bare && <div className={single ? 'contents' : headLine}>
        <input type="search" aria-label="Filter graph nodes" placeholder={!wide ? 'Filter' : calls ? 'Name or address' : 'Name, address or instruction'} value={query} spellCheck={false}
          className={cn('bg-transparent pr-2 text-ink focus-visible:-outline-offset-2', single ? 'w-60 min-w-36 shrink-[1000] border-l border-rule pl-2' : 'min-w-0 flex-1 pl-3')} onChange={event => onQuery(event.target.value)} />
        {wide && several && (
          <select aria-label="Connected component" className={cn(headWord, 'max-w-44 bg-transparent')} value={group} onChange={event => onGroup(event.target.value)}>
            {parts.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        )}
        {wide && onCollapse && <button type="button" className={headWord} onClick={onCollapse}>Collapse all</button>}
        <button type="button" className={headWord} disabled={blocked !== undefined} title={blocked} onClick={onList}>{list ? 'Diagram' : 'List and paths'}</button>
        {wide && <MenuButton label="Export" entries={() => exports}>
          {props => <button type="button" {...props} className={headWord}>Export</button>}
        </MenuButton>}
        {single && menu}
      </div>}
    </div>
  );
}

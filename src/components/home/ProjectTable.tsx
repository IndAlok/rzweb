import { ChevronDown, ChevronUp, Ellipsis } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button, ContextMenu, contextMenuAt, type ContextMenuState, type MenuEntry } from '@/components/ui';
import type { RzwebContext } from '@/lib/context/types';
import type { ProjectCard } from '@/lib/rizin/contextStore';
import { cn } from '@/lib/utils';
import { formatSize, plainText } from '@/lib/utils/format';
import type { LibrarySort, SortKey } from '@/stores/settingsStore';
import { projectName } from '../../../mcp/src/names';
import { contentsText, detailsOf, fingerprint, formatOf, openedText, stateOf } from './projectText';

const HEADS: [SortKey, string][] = [['name', 'Name'], ['format', 'Format'], ['functions', 'Functions'], ['size', 'Size'], ['opened', 'Opened']];
const NUMBERS: SortKey[] = ['functions', 'size'];
// the name has the rest.
const WIDTHS: Partial<Record<SortKey, string>> = { format: 'w-[180px]', functions: 'w-[76px]', size: 'w-[88px]', opened: 'w-[84px]' };
const CELL = 'py-[calc(var(--row)/2-1px)] ';
const NUMBER = CELL + 'whitespace-nowrap pr-4 text-right font-mono text-xs leading-5 max-xl:py-0 max-xl:pr-0 max-xl:font-sans';

interface Props {
  projects: RzwebContext[];
  cards: Map<string, ProjectCard>;
  sort: LibrarySort;
  onSort: (by: SortKey) => void;
  // the project that is being read.
  opening: string | null;
  onOpen: (project: RzwebContext) => void;
  entries: (project: RzwebContext) => MenuEntry[];
}

// the saved projects. one of its buttons is a tab stop, the arrow keys go to the others.
export function ProjectTable({ projects, cards, sort, onSort, opening, onOpen, entries }: Props) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [stop, setStop] = useState({ id: '', part: 0 });
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const place = Math.max(0, projects.findIndex(({ id }) => id === stop.id));
  const buttons = (row: number) => Array.from(body.current!.rows[row].querySelectorAll('button'));

  // when the row with the focus is gone, the one in its place takes over, unless the focus is in use elsewhere.
  const held = useRef<{ element: HTMLElement; row: number } | null>(null);
  useLayoutEffect(() => {
    const { current: last } = held;
    if (!last || last.element.isConnected) return;
    held.current = null;
    const now = document.activeElement;
    if (projects.length && (!now || now === document.body || now.closest('[role=menu], [role=dialog], [role=alertdialog]')))
      buttons(Math.min(last.row, projects.length - 1))[0].focus();
  }, [projects]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = projects.length - 1;
    const row = { ArrowDown: place + 1, ArrowUp: place - 1, PageDown: place + 10, PageUp: place - 10, Home: 0, End: last }[event.key];
    const part = { ArrowLeft: 0, ArrowRight: 1 }[event.key];
    if (row === undefined && part === undefined) return;
    event.preventDefault();
    buttons(Math.max(0, Math.min(last, row ?? place)))[part ?? stop.part].focus();
  };

  // the head has a tab stop of its own, on the column that the rows are sorted by.
  const onHeadKey = (event: KeyboardEvent<HTMLElement>) => {
    const heads = Array.from(event.currentTarget.querySelectorAll('button'));
    const at = heads.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowLeft: heads[at - 1], ArrowRight: heads[at + 1], Home: heads[0], End: heads[heads.length - 1], ArrowDown: buttons(place)[stop.part] }[event.key];
    if (!to || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    to.focus();
  };

  return (
    <>
      <table role="grid" aria-label="Projects" className="w-full table-fixed border-collapse text-left max-xl:block">
        <thead className="text-ink-3 max-xl:hidden" onKeyDown={onHeadKey}>
          <tr role="row">
            <th role="columnheader" scope="col" className="w-[15%] pb-1.5 pr-4 pt-0.5 text-xs font-normal">Contents</th>
            {HEADS.map(([key, title]) => {
              const order = sort.by !== key ? 'none' : sort.descending ? 'descending' : 'ascending';
              const Mark = sort.descending ? ChevronDown : ChevronUp;
              return (
                <th key={key} role="columnheader" scope="col" aria-sort={order} className={cn('font-normal', WIDTHS[key])}>
                  <button type="button" tabIndex={order === 'none' ? -1 : 0} onClick={() => onSort(key)}
                    className={cn('flex w-full items-center gap-0.5 pb-1.5 pr-4 pt-0.5 text-xs hover:text-ink pointer-coarse:py-3', order !== 'none' && 'text-ink', NUMBERS.includes(key) && 'justify-end')}>
                    {title}{order !== 'none' && <Mark size={12} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />}
                  </button>
                </th>
              );
            })}
            <th role="columnheader" scope="col" className="hidden w-[104px] 2xl:table-cell"><span className="sr-only">State</span></th>
            <th role="columnheader" scope="col" className="w-9 pointer-coarse:w-11"><span className="sr-only">More</span></th>
          </tr>
        </thead>
        <tbody ref={body} role="rowgroup" className="border-t border-rule max-xl:block" onKeyDown={onKeyDown}
          onFocus={event => {
            const row = event.target.closest('tr')!;
            const at = row.sectionRowIndex;
            held.current = { element: event.target, row: at };
            setStop({ id: projects[at].id, part: buttons(at).findIndex(button => button === document.activeElement) });
          }}
          onBlur={({ relatedTarget: to }) => {
            // the menu of the row and its question can still be closing when the row goes.
            if (to && !to.closest('[role=menu], [role=dialog], [role=alertdialog]')) held.current = null;
          }}>
          {projects.map((project, i) => {
            const { id, fileSize } = project;
            const card = cards.get(id);
            const name = projectName(project.name);
            const [format, kind] = formatOf(project, card);
            const [state, urgent] = stateOf(project, card);
            const tab = (part: number) => i === place && part === stop.part ? 0 : -1;
            return (
              <tr key={id} role="row" aria-busy={opening === id || undefined}
                className="cursor-pointer border-b border-rule align-top hover:bg-line max-xl:relative max-xl:grid max-xl:grid-cols-[64px_minmax(0,1fr)_auto_auto] max-xl:gap-x-3 max-xl:py-2 max-xl:pr-10 pointer-coarse:max-xl:pr-12"
                onClick={event => { if (!(event.target as Element).closest('button')) onOpen(project); }}
                onContextMenu={event => setMenu({ ...contextMenuAt(event, 'Organize ' + project.name, entries(project)), back: buttons(i)[0] })}>
                <td role="gridcell" className="py-[calc(var(--row)/2+1px)] pr-4 max-xl:order-3 max-xl:py-[5px] max-xl:pr-0 [@media(max-width:479.98px)]:order-last [@media(max-width:479.98px)]:col-span-4">
                  <span role="img" aria-label={contentsText(card)} title={contentsText(card)} className="block h-4 bg-line forced-color-adjust-none max-xl:h-2.5" style={{ background: fingerprint(card) }} />
                </td>
                <td role="gridcell" className={CELL + 'pr-4 max-xl:order-1 max-xl:col-span-3 max-xl:min-w-0 max-xl:py-0 max-xl:pr-0'}>
                  <button type="button" translate="no" tabIndex={tab(0)} title={name} onClick={() => onOpen(project)} className="block max-w-full truncate text-left font-mono hover:underline">{name}</button>
                  {state && <span className={cn('block text-xs 2xl:hidden', urgent ? 'text-danger' : 'text-ink-3')}>{state}</span>}
                  {detailsOf(project).map(text => <span key={text} className="block truncate text-xs text-ink-3" title={text}>{text}</span>)}
                  {project.jobDetail && project.job !== 'analyzing' && <span className="block text-xs text-danger [overflow-wrap:anywhere]">{plainText(project.jobDetail)}</span>}
                </td>
                <td role="gridcell" className={CELL + 'truncate pr-4 max-xl:order-4 max-xl:py-0 max-xl:pr-0 max-xl:text-xs max-xl:leading-5 [@media(max-width:479.98px)]:col-span-2'} title={[format, kind].filter(Boolean).join(', ')}>
                  {format}{kind && <span className="text-ink-3">{format && ', '}{kind}</span>}
                </td>
                <td role="gridcell" className={NUMBER + ' max-xl:order-5'}>
                  {card?.functions?.toLocaleString()}{card?.functions !== undefined && <span className="xl:hidden"> {card.functions === 1 ? 'function' : 'functions'}</span>}
                </td>
                <td role="gridcell" translate="no" className={NUMBER + ' max-xl:order-6'}>{formatSize(fileSize)}</td>
                <td role="gridcell" className={CELL + 'truncate pr-4 max-xl:order-2 max-xl:py-0 max-xl:pr-0 max-xl:text-right max-xl:text-ink-3'} title={new Date(card?.opened ?? project.updatedAt).toLocaleString()}>
                  {openedText(card?.opened ?? project.updatedAt)}
                </td>
                <td role="gridcell" className={cn(CELL + 'hidden truncate pr-2 2xl:table-cell', urgent ? 'text-danger' : 'text-ink-3')}>{state}</td>
                <td role="gridcell" className="py-[calc(var(--row)/2-5px)] text-right max-xl:absolute max-xl:right-0 max-xl:top-1/2 max-xl:-translate-y-1/2 max-xl:p-0">
                  <Button size="icon-sm" variant="ghost" className="pointer-coarse:h-11 pointer-coarse:w-11" tabIndex={tab(1)} title="More" aria-label={'Organize ' + project.name} aria-haspopup="menu"
                    onClick={({ currentTarget }) => {
                      const { left, bottom } = currentTarget.getBoundingClientRect();
                      setMenu({ x: left, y: bottom + 2, back: currentTarget, label: 'Organize ' + project.name, entries: entries(project) });
                    }}>
                    <Ellipsis size={16} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </>
  );
}

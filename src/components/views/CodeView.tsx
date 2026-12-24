import { EllipsisVertical } from 'lucide-react';
import { useRef } from 'react';
import { Button, MenuButton, type MenuItem } from '@/components/ui';
import { useWiderThan, type Listing } from '@/hooks';
import type { Address } from '@/lib/rizin/analysisModel';
import { plainText } from '@/lib/utils/format';
import { DisassemblyView, type DisassemblyViewProps } from './DisassemblyView';
import { WaitingRows } from './WaitingRows';

interface CodeViewProps extends Omit<DisassemblyViewProps, 'lines'> {
  code: Listing;
  onPage: (address: Address) => void;
  onInspect?: () => void;
  onRetry: () => void;
}

// a narrower pane has the actions of the head in a menu.
const ROOM = 640;

// a function or a page of instructions, with the way to the next page.
export function CodeView({ code: { fn, whole, reading, lines, report, problem, loading }, onPage, onInspect, onRetry, ...rows }: CodeViewProps) {
  const head = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(head, ROOM);
  const shown = lines.length > 0;
  const actions: MenuItem[] = [
    ...shown ? [{ label: 'Linear from selection', run: () => onPage(rows.address) }] : [],
    ...shown && whole?.previous != null ? [{ label: 'Previous 64', run: () => onPage(whole.previous!) }] : [],
    ...shown && whole?.next != null ? [{ label: 'Next 64', run: () => onPage(whole.next!) }] : [],
    ...onInspect ? [{ label: 'Inspect selection', run: onInspect }] : [],
  ];
  const count = `${lines.length.toLocaleString()} ${lines.length === 1 ? 'instruction' : 'instructions'}`;
  return (
    <div className="flex h-full flex-col bg-sheet">
      <div ref={head} data-head="" className="flex h-[26px] shrink-0 items-stretch border-b border-rule pl-3 leading-[25px] pointer-coarse:h-10 pointer-coarse:leading-[39px]">
        <span title={report} className="min-w-0 truncate font-mono text-xs leading-[inherit]">{fn ? plainText(fn.name) : 'Linear'}</span>
        <span className="mx-3 shrink-0 tabular-nums text-ink-3">
          {shown ? whole ? count : `first ${count}${reading ? ', loading the rest' : ''}` : loading && 'Loading disassembly'}
          {shown && whole && reading && <span className="late">, updating</span>}
        </span>
        <span className="ml-auto flex shrink-0 items-stretch">
          {wide ? actions.map(({ label, run }) => (
            <button key={label} type="button" className="px-2 text-ink-2 hover:bg-line hover:text-ink active:bg-rule focus-visible:-outline-offset-2" onClick={run}>{label}</button>
          )) : actions.length > 0 && (
            <MenuButton label="Listing" entries={() => actions}>
              {props => <button type="button" {...props} aria-label="More for the listing" title="More" className="grid w-7 place-items-center text-ink-2 hover:bg-line hover:text-ink aria-expanded:bg-line focus-visible:-outline-offset-2 pointer-coarse:w-11">
                <EllipsisVertical size={16} strokeWidth={1.5} aria-hidden="true" /></button>}
            </MenuButton>
          )}
        </span>
      </div>
      {problem && shown && <p role="status" className="flex shrink-0 items-center gap-3 border-b border-rule px-3 py-1.5">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{problem}</span>
        <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
      </p>}
      {shown ? <DisassemblyView lines={lines} {...rows} /> : loading ? <WaitingRows /> : (
        <div className="grid justify-items-start gap-3 p-3">
          <p role="status" className="max-w-prose [overflow-wrap:anywhere]">{problem || 'No instructions here. Choose a function or go to another address.'}</p>
          <div className="flex flex-wrap gap-2">
            {problem && <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>}
            <Button size="sm" variant="outline" onClick={() => onPage(rows.address)}>Linear from here</Button>
          </div>
        </div>
      )}
    </div>
  );
}

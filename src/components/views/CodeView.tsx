import { useRef } from 'react';
import { Button, type MenuItem } from '@/components/ui';
import { useWiderThan, type Listing } from '@/hooks';
import type { Address } from '@/lib/rizin/analysisModel';
import { visibleText } from '@/lib/visibleText';
import { CodeProblem, NoCode } from './CodeProblem';
import { DisassemblyView, type DisassemblyViewProps } from './DisassemblyView';
import { HeadActions } from './HeadActions';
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
  const name = fn ? visibleText(fn.name) : 'Linear';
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
        <span title={report ?? name} translate={fn ? 'no' : undefined} className="min-w-0 truncate font-mono text-xs leading-[inherit]">{name}</span>
        <span className="ml-3 mr-auto shrink-0 pr-3 tabular-nums text-ink-3">
          {shown ? whole ? count : `first ${count}${reading ? ', loading the rest' : ''}` : loading && 'Loading disassembly'}
          {shown && whole && reading && <span className="late">, updating</span>}
        </span>
        <HeadActions wide={wide} actions={actions} />
      </div>
      {problem && shown && <CodeProblem text={problem} onRetry={onRetry} />}
      {shown ? <DisassemblyView lines={lines} {...rows} /> : loading ? <WaitingRows /> : (
        <NoCode failed={!!problem} text={problem || 'No instructions here. Choose a function or go to another address.'}>
          {problem && <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>}
          <Button size="sm" variant="outline" onClick={() => onPage(rows.address)}>Linear from here</Button>
        </NoCode>
      )}
    </div>
  );
}

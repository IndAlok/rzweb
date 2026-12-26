import { useRef, useState } from 'react';
import { Button, OriginalName, type MenuItem } from '@/components/ui';
import { useWiderThan, type Listing, type SourceNotes } from '@/hooks';
import type { Address } from '@/lib/rizin/analysisModel';
import { cn } from '@/lib/utils';
import { nameTitle, visibleText } from '@/lib/visibleText';
import { CodeProblem, NoCode } from './CodeProblem';
import { DisassemblyView, type DisassemblyViewProps } from './DisassemblyView';
import { HeadActions } from './HeadActions';
import { headLine } from './headLook';
import { WaitingRows } from './WaitingRows';

interface CodeViewProps extends Omit<DisassemblyViewProps, 'lines' | 'finder' | 'nowhere'> {
  code: Listing;
  onPage: (address: Address) => void;
  onInspect?: () => void;
  sourceLines?: SourceNotes;
  onRetry: () => void;
}

// a narrower pane has the actions of the head in a menu, and a narrow one the search in a line of its own.
const WIDE = 680;
const ROOM = 600;

// a function or a page of instructions, with the way to the next page.
export function CodeView({ code: { fn, whole, reading, lines, report, problem, loading }, onPage, onInspect, onRetry, ...rows }: CodeViewProps) {
  const head = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(head, WIDE);
  const middle = useWiderThan(head, ROOM);
  const [finder, setFinder] = useState<HTMLElement | null>(null);
  const shown = lines.length > 0;
  const name = fn ? visibleText(fn.name) : 'Linear';
  const actions: MenuItem[] = [
    ...shown ? [{ label: 'Linear from selection', run: () => onPage(rows.address) }] : [],
    ...shown && whole?.previous != null ? [{ label: 'Previous 64', run: () => onPage(whole.previous!) }] : [],
    ...shown && whole?.next != null ? [{ label: 'Next 64', run: () => onPage(whole.next!) }] : [],
    ...onInspect ? [{ label: 'Inspect selection', run: onInspect }] : [],
  ];
  const { sourceLines } = rows;
  const count = `${lines.length.toLocaleString()} ${lines.length === 1 ? 'instruction' : 'instructions'}`;
  const nowhere = !whole || reading ? 'No match so far, the rest is still loading.' : fn ? 'No match in this function.' : `No match in ${lines.length === 1 ? 'this instruction' : `these ${count}`}.`;
  return (
    <div className="flex h-full flex-col bg-sheet">
      <div ref={head} data-head="" className={cn(headLine, 'pl-3')}>
        <span title={report ?? nameTitle(name, fn?.original)} translate={fn ? 'no' : undefined} className="min-w-0 shrink-[99] truncate font-mono text-xs leading-[inherit]">{name}<OriginalName name={fn?.original} title="" /></span>
        <span className="ml-3 mr-auto flex min-w-0 pr-3 tabular-nums text-ink-3">
          <span className="truncate">{shown ? whole ? count : `first ${count}${reading ? ', loading the rest' : ''}` : loading && 'Loading disassembly'}</span>
          {shown && whole && reading && <span className="late shrink-0">, updating</span>}
        </span>
        {shown && middle && <span ref={setFinder} className="flex max-w-64 flex-[1_0_9rem] border-l border-rule" />}
        <HeadActions wide={wide} actions={actions} />
      </div>
      {shown && !middle && <div ref={setFinder} className="flex h-[26px] shrink-0 border-b border-rule pointer-coarse:h-10" />}
      {problem && shown && <CodeProblem text={problem} onRetry={onRetry} />}
      {sourceLines?.problem && shown && <div role="status" className="flex shrink-0 items-center gap-3 border-b border-rule px-3 py-1.5">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{sourceLines.problem}</span>
        <Button size="sm" variant="outline" onClick={() => sourceLines.setOn(false)}>Hide source lines</Button>
      </div>}
      {shown ? <DisassemblyView lines={lines} finder={finder} nowhere={nowhere} busy={reading} {...rows} /> : loading ? <WaitingRows /> : (
        <NoCode failed={!!problem} text={problem || 'No instructions here. Choose a function or go to another address.'}>
          {problem && <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>}
          <Button size="sm" variant="outline" onClick={() => onPage(rows.address)}>Linear from here</Button>
        </NoCode>
      )}
    </div>
  );
}

import { Code } from 'lucide-react';
import { Button } from '@/components/ui';
import type { Listing } from '@/hooks';
import type { Address } from '@/lib/rizin/analysisModel';
import { DisassemblyView, type DisassemblyViewProps } from './DisassemblyView';

interface CodeViewProps extends Omit<DisassemblyViewProps, 'lines'> {
  code: Listing;
  onPage: (address: Address) => void;
  onInspect?: () => void;
}

// a function or a page of instructions, with the way to the next page.
export function CodeView({ code: { fn, whole, reading, lines, report, problem, loading }, onPage, onInspect, ...rows }: CodeViewProps) {
  const { sourceLines } = rows;
  const inspect = onInspect && <button className="underline" onClick={onInspect}>Inspect selection</button>;
  if (lines.length > 0) return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b px-3 py-1 text-xs">
        <span title={report}>{fn?.name ?? 'Linear'} · {!whole && 'first '}{lines.length} instructions</span>
        {inspect}
        <button className="underline" onClick={() => onPage(rows.address)}>Linear from selection</button>
        {([['Previous 64', whole?.previous], ['Next 64', whole?.next]] as const).map(([name, start]) => start != null &&
          <button key={name} className="underline" onClick={() => onPage(start)}>{name}</button>)}
        {sourceLines && <label><input type="checkbox" checked={sourceLines.on} onChange={event => sourceLines.setOn(event.target.checked)} /> Source lines</label>}
        {reading && <span className="ml-auto text-muted-foreground">{whole ? 'Updating…' : 'Loading the rest…'}</span>}
      </div>
      {problem && <p role="status" className="border-b bg-muted/30 px-3 py-2 text-xs">{problem}</p>}
      {sourceLines?.problem && <p role="status" className="border-b bg-muted/30 px-3 py-2 text-xs">{sourceLines.problem}</p>}
      <div className="min-h-0 flex-1"><DisassemblyView lines={lines} {...rows} /></div>
    </div>
  );
  if (loading) return (
    <div className="flex h-full items-center justify-center text-muted-foreground">
      Loading disassembly...
    </div>
  );
  return (
    <div className="flex h-full flex-col items-center justify-center text-muted-foreground gap-4">
      <Code className="h-12 w-12 opacity-30" />
      <p role="status">{problem || 'No instructions here. Choose a function or go to another address.'}</p>
      {onInspect && <Button size="sm" variant="outline" onClick={onInspect}>Inspect selection</Button>}
    </div>
  );
}

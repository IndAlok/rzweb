import { ChevronRight, Copy, SquareTerminal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Select } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { describeRequest } from '@/lib/rizin/closing';
import { mainCommand, type EngineCommand, type LoggedRequest } from '@/lib/rizin/engineLog';
import { cn } from '@/lib/utils';
import { amount, duration, trouble } from './chip';
import { filterLog, logFilters, type LogFilter } from './logFilter';

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

const asText = (requests: readonly LoggedRequest[]) => [...requests].reverse().flatMap(({ at, commands }) =>
  commands.map(({ command, ms, size, failed }) => [new Date(at).toISOString(), duration(ms), amount(size), failed ? 'failed' : 'ok', command].join('\t'))).join('\n');

function CommandRow({ entry: { command, ms, size, failed }, problem = failed && 'failed', copy, run, className }: {
  entry: EngineCommand; problem?: string | false; copy: (text: string) => void; run: (command: string) => void; className?: string;
}) {
  return (
    <div className={cn('group/row flex min-w-0 flex-1 items-center gap-3', className)}>
      <p className={cn('min-w-0 flex-1 select-text truncate', failed && 'text-danger')} title={command}>{command}</p>
      <span className="flex shrink-0 opacity-0 focus-within:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100">
        <Button variant="ghost" size="icon-sm" className="h-5 w-6" title="Copy command" onClick={() => copy(command)}><Copy size={13} strokeWidth={1.5} aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon-sm" className="h-5 w-6" title="Run in the terminal" onClick={() => run(command)}><SquareTerminal size={13} strokeWidth={1.5} aria-hidden="true" /></Button>
      </span>
      {problem && <p className="shrink-0 font-sans text-danger">{problem}</p>}
      <p className="w-16 shrink-0 text-right tabular-nums whitespace-nowrap text-ink-2 max-sm:w-14">{duration(ms)}</p>
      <p className="w-16 shrink-0 text-right tabular-nums text-ink-3 max-sm:hidden">{amount(size)}</p>
    </div>
  );
}

function Request({ request, copy, run }: { request: LoggedRequest; copy: (text: string) => void; run: (command: string) => void }) {
  const [open, setOpen] = useState(false);
  const { at, method, commands, more } = request;
  const main = mainCommand(commands);
  if (!main) return null;
  const rest = commands.length - 1 + more;
  return (
    <li className="border-b border-rule/60">
      <div className="flex min-h-row items-center gap-3 px-3 hover:bg-line">
        <button type="button" aria-expanded={open} disabled={!rest} title={rest ? `${rest} more` : undefined} aria-label={`All commands of ${main.command}`}
          className="-ml-1 grid h-5 w-5 shrink-0 place-items-center text-ink-3 disabled:invisible pointer-coarse:-mx-3 pointer-coarse:h-11 pointer-coarse:w-11" onClick={() => setOpen(!open)}>
          <ChevronRight size={14} strokeWidth={1.5} className={cn(open && 'rotate-90')} aria-hidden="true" />
        </button>
        <time className="shrink-0 tabular-nums text-ink-3 max-sm:hidden" dateTime={new Date(at).toISOString()}>{clock.format(at)}</time>
        <p className="w-40 shrink-0 truncate font-sans text-ink-2 max-md:hidden">{method ? describeRequest(method) : 'the engine itself'}</p>
        <CommandRow entry={{ ...main, ms: request.ms, size: request.size }} problem={trouble(request)} copy={copy} run={run} />
      </div>
      {open && (
        <div className="grid gap-px pb-1 pl-9 pr-3 sm:pl-[108px]">
          {commands.map((entry, i) => <CommandRow key={i} entry={entry} copy={copy} run={run} />)}
          {more > 0 && <p className="font-sans text-ink-3">{more} quicker ones are not kept.</p>}
        </div>
      )}
    </li>
  );
}

// every command that rizin ran for the page, the last one first.
export function EngineLogDialog({ instance, close, copy, run }: {
  instance: RizinInstance; close: () => void; copy: (text: string) => void; run: (command: string) => void;
}) {
  const { log } = instance;
  const [requests, setRequests] = useState(log.requests);
  const [filter, setFilter] = useState<LogFilter>('all');
  const [text, setText] = useState('');
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => log.listen(() => setRequests(log.requests)), [log]);
  const shown = filterLog(requests, filter, text);

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent focusFirst={search} className="flex max-w-4xl flex-col gap-3 max-sm:h-dvh sm:h-[min(80vh,720px)] short:h-auto">
        <DialogHeader>
          <DialogTitle>Engine log</DialogTitle>
          <DialogDescription>The commands that Rizin ran for this page, up to the last 200 questions. They stay in memory only.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Input ref={search} aria-label="Filter commands" placeholder="Filter commands" className="h-control w-56 max-sm:w-full" value={text} onChange={event => setText(event.target.value)} />
          <Select aria-label="Show" className="h-control max-sm:min-w-0 max-sm:flex-1" value={filter} onChange={event => setFilter(event.target.value as LogFilter)}>
            {Object.entries(logFilters).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          <p role="status" className="mr-auto text-ink-2 max-sm:order-last max-sm:w-full">{shown.length} of {requests.length}</p>
          <Button variant="outline" size="sm" disabled={!shown.length} onClick={() => copy(asText(shown))}>Copy all</Button>
          <Button variant="outline" size="sm" disabled={!requests.length} onClick={() => log.clear()}>Clear</Button>
        </div>
        {shown.length
          ? <ul aria-label="Commands" className="-mx-5 -mb-5 min-h-0 flex-1 overflow-y-auto border-t border-rule font-mono text-xs">
            {shown.map(request => <Request key={request.id} request={request} copy={copy} run={run} />)}
          </ul>
          : <p className="py-8 text-center text-ink-2">{requests.length ? 'No command fits this filter.' : 'Rizin has not run anything since the log was cleared.'}</p>}
      </DialogContent>
    </Dialog>
  );
}

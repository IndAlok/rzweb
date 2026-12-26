import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { MenuButton } from '@/components/ui';
import type { MenuEntry } from '@/components/ui/Menu';
import { useEngineData, useEngineState } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { formatAddressShort } from '@/lib/utils/format';
import { cn } from '@/lib/utils';
import type { ActivePanel } from '@/stores';
import type { RzSection } from '@/types/rizin';
import { locationPath, type PathPart } from '../../../mcp/src/locationPath';
import { amount, commandOf, duration } from './chip';
import { StatusRow } from './StatusRow';

const part = 'flex h-full shrink-0 items-center border-r border-rule px-3';

export function StatusLine({ children }: { children: ReactNode }) {
  return (
    <footer aria-label="Status" className="safe-bottom relative box-content flex h-6 shrink-0 items-center whitespace-nowrap border-t border-rule bg-chrome font-mono text-xs text-ink-2">
      {children}
    </footer>
  );
}

// the address on screen, with its section, its function and the distance from there.
export const Location = memo(function Location({ instance, address, revision, links, sections, open, copy, className }: {
  instance: RizinInstance;
  address: Address;
  revision: number;
  links: Parameters<typeof locationPath>[2];
  sections: readonly RzSection[];
  open: (address: Address) => void;
  copy: (text: string) => void;
  className?: string;
}) {
  const { value, error } = useEngineData(instance, address, revision,
    async rz => locationPath(address, await rz.describeAddress(address), links), true, 'location');
  // the last path stays for a moment, or it would flicker with every step.
  const last = useRef<PathPart[]>([]);
  if (value) last.current = value;
  const access = sections.find(({ name }) => name === last.current[0]?.name)?.perm;
  return <>
    <button type="button" translate="no" title="Copy address" onClick={() => copy(address64(address)!)} className="h-full shrink-0 pl-3 text-ink hover:underline focus-visible:-outline-offset-2 max-lg:hidden max-sm:block max-sm:h-11 max-sm:pl-0">{formatAddressShort(address)}</button>
    <nav aria-label="Location" translate={error ? undefined : 'no'} className={cn('flex h-full min-w-0 shrink items-center overflow-hidden border-r border-rule px-3 sm:max-w-[40%]', !value && !error && 'invisible transition-[visibility] delay-200', className)}>
      {error ? <p role="status" title={error} className="truncate">Section and function not read: {error}</p> : last.current.map(({ name, address: at }, index) => (
        <button key={index} type="button" title={address64(at)!} onClick={() => open(at)}
          className={cn('truncate hover:text-ink hover:underline max-sm:h-full', index === 1 && 'text-ink', index && !/^[+-]0x/.test(name) && 'ml-3', name.length < 12 && 'shrink-0')}>
          {name}
        </button>
      )).concat(access && last.current.length ? [<p key="access" className="ml-3 shrink-0 text-ink-3" title="What the section allows">{access.replace(/^-(?=...$)/, '')}</p>] : [])}
    </nav>
  </>;
});

// the bytes that are selected in a view.
export function Selected({ instance, row }: { instance: RizinInstance; row?: boolean }) {
  const { from, to } = useEngineState(instance, rz => ({ from: rz?.selected?.from, to: rz?.selected?.to }));
  if (from === undefined || to === undefined) return null;
  const count = to - from;
  const words = `${count.toLocaleString('en-US')} ${count === 1 ? 'byte' : 'bytes'}`;
  const range = `file offset 0x${from.toString(16)} to 0x${(to - 1).toString(16)}`;
  if (row) return <StatusRow name="Selection"><p className="font-mono text-xs">{words}, {range}</p></StatusRow>;
  return <StatusPart className="border-l-0 border-r" title={'From ' + range}>{words} selected</StatusPart>;
}

// what rizin ran for the view on screen, with its time and the size of its answer.
export const CommandChip = memo(function CommandChip({ instance, view, copy, run, showLog, className }: {
  instance: RizinInstance;
  view: ActivePanel;
  copy: (text: string) => void;
  run: (command: string) => void;
  showLog: () => void;
  className?: string;
}) {
  const { log } = instance;
  const [, update] = useState(0);
  // several questions of one step end at once.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = log.listen(() => { timer ??= setTimeout(() => { timer = undefined; update(count => count + 1); }, 60); });
    return () => { stop(); clearTimeout(timer); };
  }, [log]);
  const shown = commandOf(log, view);
  if (!shown) return null;
  const { command: { command }, request: { ms, size } } = shown;
  const entries = (): MenuEntry[] => [
    { label: 'Copy command', run: () => copy(command) },
    { label: 'Run in the terminal', run: () => run(command) },
    null,
    { label: 'Engine log', run: showLog },
  ];
  return (
    <MenuButton label="Command of this view" entries={entries}>
      {props => (
        <button type="button" {...props} title="What Rizin ran for this view" className={cn(part, 'min-w-0 shrink gap-3 text-ink-3 hover:bg-line focus-visible:-outline-offset-2 aria-expanded:bg-line', className ?? 'max-lg:hidden')}>
          <span className="min-w-0 truncate"><span aria-hidden="true">$ </span><span translate="no" className="text-ink">{command}</span></span>
          <span className="shrink-0 tabular-nums">{duration(ms)}</span>
          <span className="shrink-0 tabular-nums max-xl:hidden">{amount(size)}</span>
        </button>
      )}
    </MenuButton>
  );
});

export const StatusPart = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('flex h-full shrink-0 items-center border-l border-rule px-3', className)} {...props} />;

export const StatusButton = ({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={cn('flex h-full shrink-0 items-center border-l border-rule px-3 enabled:hover:bg-line enabled:hover:text-ink focus-visible:-outline-offset-2', className)} {...props} />
);

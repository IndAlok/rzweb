import * as Popover from '@radix-ui/react-popover';
import { memo, useCallback, useEffect, useState, type RefObject } from 'react';
import { Button } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { describeRequest } from '@/lib/rizin/closing';
import { cn } from '@/lib/utils';
import { formatPosition } from '@/lib/utils/format';
import { useTabStore } from '@/stores';
import { tabName } from '@/stores/tabStore';

interface EngineStateProps {
  engines: RefObject<Map<string, { instance: RizinInstance; ready: boolean }>>;
  // what to say while the shown tab has no engine.
  missing?: string;
  show: (id: string) => void;
  report: (instance: RizinInstance, error: unknown) => void;
  // shows the work at once, in a list of states that closes with the next step.
  leaveList?: () => void;
}

interface Work {
  id: string;
  name: string;
  instance: RizinInstance;
  text: string;
  seconds: number;
  // how far a large file is read.
  read?: string;
}

// a shorter request would only make the word flicker.
const SHORT = 300;

const time = (seconds: number) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

// what the engine of the shown tab does, and the work in all open tabs behind it.
export const EngineState = memo(function EngineState({ engines, missing, show, report, leaveList }: EngineStateProps) {
  const activeId = useTabStore(state => state.activeTabId);
  const [work, setWork] = useState<Work[]>([]);
  const [open, setOpen] = useState(false);

  const look = useCallback(() => {
    const now = performance.now();
    const next = useTabStore.getState().tabs.flatMap(tab => {
      const { id } = tab;
      const { instance, ready } = engines.current.get(id) ?? {};
      const since = instance?.busySince;
      if (!instance || !ready || since == null || now - since < SHORT) return [];
      const stage = instance.job?.status === 'analyzing' ? ` (${instance.job.phase})` : '';
      return [{ id, name: tabName(tab), instance, text: describeRequest(instance.waiting[0]) + stage, seconds: Math.round((now - since) / 1000),
        read: instance.reading ? formatPosition(instance.reading) : undefined }];
    });
    setWork(last => last.length || next.length ? next : last);
  }, [engines]);
  useEffect(() => {
    const timer = setInterval(look, 500);
    return () => clearInterval(timer);
  }, [look]);

  const own = work.find(({ id }) => id === activeId);
  const others = work.length - Number(!!own);

  const end = ({ instance }: Work) => {
    if (instance.job?.status === 'analyzing') void instance.cancelAnalysis().catch(error => report(instance, error));
    else instance.stop();
    look();
  };
  const ending = ({ instance }: Work) => {
    const analysis = instance.job?.status === 'analyzing';
    const step = instance.stopStep();
    if (analysis ? instance.cancelling : step === 'wait') return analysis ? 'Cancelling…' : 'Stopping…';
    return analysis ? 'Cancel' : step === 'ask' ? 'Stop' : null;
  };

  const list = work.length ? (
    <ul className="grid gap-2">
      {work.map(item => {
        const label = ending(item);
        return (
          <li key={item.id} className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p translate="no" className="truncate font-mono text-xs" title={item.name}>{item.name}</p>
              <p className="text-ink-2">Working on {item.text}, {time(item.seconds)}{item.read && ', ' + item.read}</p>
            </div>
            {label && <Button variant="outline" size="sm" disabled={label.endsWith('…')} onClick={() => end(item)}>{label}</Button>}
            {item.id !== activeId && <Button variant="outline" size="sm" onClick={() => {
              setOpen(false);
              leaveList?.();
              show(item.id);
            }}>Show</Button>}
          </li>
        );
      })}
    </ul>
  ) : <p className="text-ink-2">Nothing is running.</p>;
  if (leaveList) return <section aria-label="Running work">{missing ? <p className="text-ink-2">The engine is {missing === 'Loading' ? 'loading' : 'not open'}.</p> : list}</section>;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger title="Show running work" className="flex h-full items-center gap-2 px-3 hover:bg-line hover:text-ink focus-visible:-outline-offset-2">
        {/* filled while it works */}
        <span aria-hidden="true" className={cn('h-2 w-2 border', missing ? 'border-ink-3' : 'border-ink-2', own && 'bg-ink')} />
        <span className="min-w-[4ch]">{missing ?? (own ? 'Busy' : 'Ready')}</span>
        {others > 0 && <span>{others} in other tabs</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={4} collisionPadding={8} aria-label="Running work"
          className="z-50 max-h-[50vh] w-80 max-w-[calc(100vw-16px)] overflow-y-auto rounded-lg border border-edge bg-raised p-3 text-ink shadow-md outline-none">
          {list}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
});

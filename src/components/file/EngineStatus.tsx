import * as Popover from '@radix-ui/react-popover';
import { useCallback, useEffect, useState, type RefObject } from 'react';
import { Button } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { describeRequest } from '@/lib/rizin/closing';
import { cn } from '@/lib/utils';
import { formatPosition } from '@/lib/utils/format';
import { useTabStore } from '@/stores';

interface EngineStatusProps {
  engines: RefObject<Map<string, { instance: RizinInstance; ready: boolean }>>;
  // what to say while the shown tab has no engine.
  missing?: string;
  show: (id: string) => void;
  report: (instance: RizinInstance, error: unknown) => void;
}

interface Work {
  id: string;
  name: string;
  instance: RizinInstance;
  text: string;
}

// a shorter request would only make the mark flicker.
const SHORT = 300;

const time = (seconds: number) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

// what the engine of the shown tab does, and the work in all open tabs behind it.
export function EngineStatus({ engines, missing, show, report }: EngineStatusProps) {
  const activeId = useTabStore(state => state.activeTabId);
  const [work, setWork] = useState<Work[]>([]);
  const [open, setOpen] = useState(false);

  const look = useCallback(() => {
    const now = performance.now();
    const next = useTabStore.getState().tabs.flatMap(({ id, file }) => {
      const { instance, ready } = engines.current.get(id) ?? {};
      const since = instance?.busySince;
      if (!instance || !ready || since == null || now - since < SHORT) return [];
      const stage = instance.job?.status === 'analyzing' ? ` (${instance.job.phase})` : '';
      const { reading } = instance;
      const text = [describeRequest(instance.waiting[0]) + stage, time(Math.round((now - since) / 1000)), ...reading ? [formatPosition(reading)] : []];
      return [{ id, name: file.name, instance, text: text.join(' · ') }];
    });
    setWork(last => last.length || next.length ? next : last);
  }, [engines]);
  useEffect(() => {
    const timer = setInterval(look, 500);
    return () => clearInterval(timer);
  }, [look]);

  const own = work.some(({ id }) => id === activeId);
  const others = work.length - Number(own);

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

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger title="Show running work"
        className="flex items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <span className={cn('h-2 w-2 rounded-full', missing ? 'bg-muted' : own ? 'bg-warning' : 'bg-green-500')} />
        {missing ?? (own ? 'Busy' : 'Ready')}{others > 0 && ` · ${others} running`}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} collisionPadding={8} aria-label="Running work"
          className="z-50 max-h-[50vh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border bg-popover p-3 text-xs text-popover-foreground shadow-md">
          {work.length ? (
            <ul className="space-y-2">
              {work.map(item => {
                const label = ending(item);
                return (
                  <li key={item.id} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium" title={item.name}>{item.name}</p>
                      <p className="text-[10px] text-muted-foreground">Working on {item.text}</p>
                    </div>
                    {label && <Button variant="outline" size="sm" disabled={label.endsWith('…')} onClick={() => end(item)}>{label}</Button>}
                    {item.id !== activeId && <Button variant="outline" size="sm" onClick={() => {
                      setOpen(false);
                      show(item.id);
                    }}>Show</Button>}
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-muted-foreground">Nothing is running.</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

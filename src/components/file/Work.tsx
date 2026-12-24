import { useCallback, useState } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Progress } from '@/components/ui';

interface Work {
  text: string;
  done: number;
  total: number;
  stop: AbortController;
}

export type Report = (done: number, total: number, text?: string) => void;

// a task that can take minutes. it says how far it is and can be stopped, which is no error.
export function useWork(title: string) {
  const [work, setWork] = useState<Work | null>(null);

  const run = useCallback(async (text: string, task: (signal: AbortSignal, report: Report) => Promise<unknown>) => {
    const stop = new AbortController();
    setWork({ text, stop, done: 0, total: 0 });
    try {
      await task(stop.signal, (done, total, now = text) => setWork({ text: now, stop, done, total }));
    } catch (error) {
      if (!stop.signal.aborted) throw error;
    } finally {
      setWork(null);
    }
  }, []);

  const cancel = () => work?.stop.abort(new DOMException('Cancelled', 'AbortError'));
  const view = work && (
    <Dialog open onOpenChange={cancel}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription role="status" className="break-words">{work.text}</DialogDescription>
        </DialogHeader>
        {work.total > 0 && <Progress aria-label={work.text} value={work.done} max={work.total} />}
        <DialogFooter>
          <Button variant="outline" disabled={work.stop.signal.aborted} onClick={cancel}>Cancel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { run, busy: !!work, view };
}

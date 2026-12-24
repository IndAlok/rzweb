import { useEffect, useLayoutEffect, useReducer, useState } from 'react';
import { Button, Progress } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { analysisNote } from '@/lib/rizin/analysisNote';
import { describeRequest } from '@/lib/rizin/closing';
import { cn } from '@/lib/utils';
import { formatPosition } from '@/lib/utils/format';

interface AnalysisBarProps {
  instance: RizinInstance | null;
  stopped: boolean;
  onStart: () => void;
  onCancel: () => void;
  onRestart: () => void;
}

const SLOW = 5000;

export function AnalysisBar({ instance, stopped, onStart, onCancel, onRestart }: AnalysisBarProps) {
  // an external store would render the whole page once more for each reply.
  const [, update] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => instance?.onStateChanged(update), [instance]);
  const job = instance?.job ?? null;
  const edited = !!instance && (instance.isDirty || instance.edits.undo || instance.edits.redo);
  const [slow, setSlow] = useState('');

  useEffect(() => {
    const look = () => {
      const since = instance?.busySince;
      setSlow(since != null && performance.now() - since > SLOW ? describeRequest(instance?.waiting[0]) : '');
    };
    look();
    const timer = setInterval(look, 1000);
    return () => clearInterval(timer);
  }, [instance]);

  const running = job?.status === 'analyzing';
  const reading = instance?.reading;
  const cancelling = !!instance?.cancelling;
  const step = instance?.stopStep() ?? 'restart';
  const stuck = step === 'restart' && (!!slow || cancelling);
  const restart = stuck ? ' Restarting the engine ends it now and opens the last save.' : '';
  const note = running ? {
      text: cancelling ? 'Cancelling the analysis…' : job.message,
      detail: (step === 'restart' ? 'Cancel takes effect after the current stage.'
        : 'Cancel undoes the unfinished stage and keeps the finished ones.') + restart,
    }
    : slow ? { text: 'Rizin is still working on ' + slow + '.', detail: (reading ? formatPosition(reading) + ' read. ' : '') + 'Everything else in this tab waits for it.' + restart }
    : instance && analysisNote({ state: instance.analysisState, analyzed: instance.analyzed, job, edited, stopped });

  return <>
    <p role="status" className="sr-only">{note?.text}</p>
    {note && (
      <section aria-label="Analysis" className={cn(
        'flex items-center gap-3 border-b border-border px-3 py-2 sm:px-4',
        !running && !slow && job?.status === 'failed' ? 'bg-destructive/10' : 'bg-primary/5'
      )}>
        <div className="min-w-0 flex-1">
          <p className="break-words text-xs font-medium text-foreground">{note.text}</p>
          {note.detail && <p className="mt-0.5 text-[10px] text-muted-foreground">{note.detail}</p>}
          {running && <div className="mt-1 w-full max-w-md"><Progress aria-label="Analysis" value={job.progress} /></div>}
        </div>
        {running && <Button variant="outline" size="sm" disabled={cancelling} onClick={onCancel}>{cancelling ? 'Cancelling…' : 'Cancel'}</Button>}
        {slow && !running && step !== 'restart' &&
          <Button variant="outline" size="sm" disabled={step === 'wait'} onClick={() => instance?.stop()}>{step === 'wait' ? 'Stopping…' : 'Stop'}</Button>}
        {stuck && <Button variant="outline" size="sm" onClick={onRestart}>Restart engine</Button>}
        {!running && !slow && <Button variant="outline" size="sm" onClick={onStart}>Continue analysis</Button>}
      </section>
    )}
  </>;
}

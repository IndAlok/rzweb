import { memo, useEffect, useLayoutEffect, useReducer, useState } from 'react';
import { Button, LastMessage, Progress } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { noteOf } from '@/lib/rizin/analysisNote';
import { describeRequest } from '@/lib/rizin/closing';
import { cn } from '@/lib/utils';

interface AnalysisStateProps {
  instance: RizinInstance | null;
  stopped: boolean;
  // a strip above the bottom bar of a small screen. without it the parts of a status line.
  strip?: boolean;
  onStart: () => void;
  onCancel: () => void;
  onRestart: () => void;
}

const SLOW = 5000;

// the running work and what can be done about it, or else the last message. nothing moves when it changes.
export const AnalysisState = memo(function AnalysisState({ instance, stopped, strip, onStart, onCancel, onRestart }: AnalysisStateProps) {
  // an external store would render the whole page once more for each reply.
  const [, update] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => instance?.onStateChanged(update), [instance]);
  const job = instance?.job ?? null;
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
  const cancelling = !!instance?.cancelling;
  const step = instance?.stopStep() ?? 'restart';
  const stuck = step === 'restart' && (!!slow || cancelling);
  const restart = stuck ? ' Restarting the engine ends it now and opens the last save.' : '';
  const note = running ? {
      text: cancelling ? 'Cancelling the analysis…' : job.message,
      detail: (step === 'restart' ? 'Cancel takes effect after the current stage.'
        : 'Cancel undoes the unfinished stage and keeps the finished ones.') + restart,
    }
    : slow ? { text: 'Rizin is still working on ' + slow + '.', detail: 'Everything else in this tab waits for it.' + restart }
    : instance && noteOf(instance, stopped);
  const failed = !running && !slow && job?.status === 'failed';
  const button = strip ? 'shrink-0' : 'h-5 shrink-0';

  return (
    <div className={strip ? 'relative shrink-0 bg-chrome' : 'flex min-w-0 flex-1 items-center gap-3 px-3 font-sans text-sm'}>
      <p role="status" className="sr-only">{note?.text}</p>
      {note ? (
        <section aria-label="Analysis" className={cn('flex min-w-0 items-center gap-3', strip && 'min-h-11 border-t border-rule px-3 py-1')}>
          {running && <Progress value={job.progress} label="Analysis" className={cn('shrink-0', strip ? 'w-14' : 'w-24')} />}
          <p className={cn('min-w-0', strip ? 'line-clamp-3 flex-1' : 'truncate', failed ? 'text-danger' : 'text-ink')} title={[note.text, note.detail].filter(Boolean).join('\n')}>
            {note.text}{note.detail && <span className="text-ink-2"> {note.detail}</span>}
          </p>
          {running && <Button variant="outline" size="sm" className={button} disabled={cancelling} onClick={onCancel}>{cancelling ? 'Cancelling…' : 'Cancel'}</Button>}
          {slow && !running && step !== 'restart' &&
            <Button variant="outline" size="sm" className={button} disabled={step === 'wait'} onClick={() => instance?.stop()}>{step === 'wait' ? 'Stopping…' : 'Stop'}</Button>}
          {stuck && <Button variant="outline" size="sm" className={button} onClick={onRestart}>Restart engine</Button>}
          {!running && !slow && <Button variant="outline" size="sm" className={button} onClick={onStart}>Continue analysis</Button>}
        </section>
      ) : null}
      {/* what worked is still said while the note is in its place. */}
      <LastMessage className={strip ? 'absolute inset-x-0 bottom-full z-20 border-t border-rule bg-raised px-3 py-2 empty:hidden' : note ? 'sr-only' : undefined} />
    </div>
  );
});

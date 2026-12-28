import { memo, useEffect, useId, useState } from 'react';
import { Button, LastMessage, Progress } from '@/components/ui';
import { useEngineState } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { noteOf } from '@/lib/rizin/analysisNote';
import { describeRequest } from '@/lib/rizin/closing';
import { cn } from '@/lib/utils';
import { formatPosition } from '@/lib/utils/format';

interface AnalysisStateProps {
  instance: RizinInstance | null;
  stopped: boolean;
  strip?: boolean;
  onStart: () => void;
  onCancel: () => void;
  onRestart: () => void;
}

const SLOW = 5000;

// only what is shown, as every engine reply carries its state.
const stateOf = (instance: RizinInstance | null, stopped: boolean) => {
  const job = instance?.job;
  const left = instance && noteOf(instance, stopped);
  const reading = instance?.reading;
  return {
    status: job?.status, message: job?.message ?? '', progress: job?.progress ?? 0,
    cancelling: !!instance?.cancelling, read: reading ? formatPosition(reading) + (reading.engine ? ' loaded.' : ' read.') : '',
    loads: reading?.engine ? describeRequest(instance?.waiting[0]) : '', step: instance?.stopStep() ?? 'restart', left: left?.text, detail: left?.detail,
  };
};

export const AnalysisState = memo(function AnalysisState({ instance, stopped, strip, onStart, onCancel, onRestart }: AnalysisStateProps) {
  const { status, message, progress, cancelling, read, loads, step, left, detail } = useEngineState(instance, rz => stateOf(rz, stopped));
  const [slow, setSlow] = useState('');
  const about = useId();

  useEffect(() => {
    const look = () => {
      const since = instance?.busySince;
      setSlow(since != null && performance.now() - since > SLOW ? describeRequest(instance?.waiting[0]) : '');
    };
    look();
    const timer = setInterval(look, 1000);
    return () => clearInterval(timer);
  }, [instance]);

  const running = status === 'analyzing';
  const busy = slow || loads;
  const stuck = step === 'restart' && (!!slow || cancelling);
  const restart = stuck ? ' Restarting the engine ends it now.' : '';
  const note = running ? {
      text: cancelling ? 'Cancelling the analysis…' : message, moving: loads && !cancelling ? read : '',
      detail: (step === 'restart' ? 'Cancel takes effect after the current stage.'
        : 'Cancel undoes the unfinished stage and keeps the finished ones.') + restart,
    }
    : busy ? { text: loads ? 'Loading files of the engine for ' + loads + '.' : 'Rizin is still working on ' + slow + '.', moving: read, detail: 'Everything else in this tab waits for it.' + restart }
    : left === undefined ? null : { text: left, moving: '', detail };
  const failed = !running && !busy && status === 'failed';
  const button = strip ? 'shrink-0' : 'h-5 shrink-0';

  // a smaller share costs a fraction of a pixel and truncates the name.
  return (
    <div className={strip ? 'relative shrink-0 bg-chrome' : cn('flex items-center gap-3 px-3 font-sans text-sm', note ? 'flex-1' : 'min-w-0 shrink-[99999] grow')}>
      {/* numbers change every second, so only the stage is announced. */}
      <p aria-live="polite" aria-atomic="true" className="sr-only">{note?.text.split(' So far ')[0]}</p>
      {note ? (
        <section aria-label="Analysis" className={cn('flex items-center gap-3', strip ? 'min-h-11 border-t border-rule px-3 py-1 low:min-h-0' : 'flex-1')}>
          {running && <Progress value={progress} label="Analysis" className={cn('shrink-0', strip ? 'w-14' : 'w-24')} />}
          <p className={cn(strip ? 'line-clamp-3 min-w-0 flex-1 low:line-clamp-1' : 'w-0 max-w-max grow truncate', failed ? 'text-danger' : 'text-ink')} title={[note.text, note.moving, note.detail].filter(Boolean).join('\n')}>
            {note.text}{note.moving && ' ' + note.moving}{note.detail && <span id={about} className={running && !strip ? 'sr-only' : 'text-ink-2'}> {note.detail}</span>}
          </p>
          {running && <Button variant="outline" size="sm" className={button} disabled={cancelling} title={note.detail} aria-describedby={about} onClick={onCancel}>{cancelling ? 'Cancelling…' : 'Cancel'}</Button>}
          {busy && !running && step !== 'restart' &&
            <Button variant="outline" size="sm" className={button} disabled={step === 'wait'} onClick={() => instance?.stop()}>{step === 'wait' ? 'Stopping…' : 'Stop'}</Button>}
          {stuck && <Button variant="outline" size="sm" className={button} onClick={onRestart}>Restart engine</Button>}
          {!running && !busy && <Button variant="outline" size="sm" className={button} onClick={onStart}>Continue analysis</Button>}
        </section>
      ) : null}
      <LastMessage above={strip || !!note} />
    </div>
  );
});

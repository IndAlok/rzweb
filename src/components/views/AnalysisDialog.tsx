import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Button, Check, Dialog, DialogPanel, Field, Input } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/reasons';
import { useSettingsStore } from '@/stores';
import { address64 } from '../../../mcp/src/location';
import { countText, depths, passes, passIds, planSteps, timeText, type AnalysisPlan, type PassId, type StepResult } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';

interface Props {
  instance: RizinInstance;
  // settles when the analysis ends, or rejects when it cannot start.
  start: (plan: AnalysisPlan) => Promise<unknown>;
  // for what goes wrong after the dialog has closed.
  report: (error: unknown) => void;
  close: () => void;
}

const lastRun = (run: StepResult) => `Last run took ${timeText(run.milliseconds)}. After it: ${countText(run)}.`;

export function AnalysisDialog({ instance, start, report, close }: Props) {
  const [, update] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => instance.onStateChanged(update), [instance]);
  const { depth, wanted, runs } = instance.analyzed;
  const usual = useSettingsStore(state => state.analysisDepth);
  const [choice, setChoice] = useState(() => Math.max(depth, wanted) || usual);
  const [chosen, setChosen] = useState<PassId[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [refusal, setRefusal] = useState('');
  // asked for, while the engine still answers something else.
  const [waiting, setWaiting] = useState(false);
  const closed = useRef(false);

  const running = instance.job?.status === 'analyzing';
  const latest = Object.values(runs).reduce<StepResult | undefined>((last, run) => !last || run.at > last.at ? run : last, undefined);
  const alone = !choice;

  function makePlan(): AnalysisPlan {
    if (!alone) return { depth: choice, again: choice <= depth };
    if (!from.trim() && !to.trim()) return { passes: chosen };
    const range = { from: address64(from.trim()), to: address64(to.trim()) };
    if (!range.from || !range.to) throw new Error('Enter both ends of the range as addresses, such as 0x1000.');
    return { passes: chosen, range: { from: range.from, to: range.to } };
  }

  let plan: AnalysisPlan | undefined;
  let text = '';
  try {
    const next = makePlan();
    const steps = planSteps(next, depth, runs, wanted);
    const last = steps.map(id => runs[id]?.milliseconds);
    text = `Runs ${steps.join(', ')}${next.again ? ' again' : ''}.`
      + (alone && steps.some(id => !chosen.includes(id as PassId)) ? ' The ones you did not choose have to run first.' : '')
      + (!next.range && last.every(time => time !== undefined) ? ` That took ${timeText(last.reduce<number>((sum, time) => sum + time!, 0))} last time.` : '');
    plan = next;
  } catch (error) {
    text = (error as Error).message;
  }
  const ready = plan && !running && !waiting;

  function leave() {
    closed.current = true;
    close();
  }

  function run() {
    if (!ready) return;
    setRefusal('');
    setWaiting(true);
    const stop = instance.onJob(() => {
      stop();
      if (!closed.current) leave();
    });
    start(plan!).catch((error: unknown) => {
      stop();
      if (closed.current) return report(error);
      setWaiting(false);
      setRefusal(reasonOf(error));
    });
  }

  // the dialog focuses the first control that tab can reach, which has to be the chosen one.
  const option = (value: number) => ({ type: 'radio' as const, name: 'analysis', checked: choice === value,
    tabIndex: choice === value ? 0 : -1, onChange: () => setChoice(value) });

  return (
    <Dialog open onOpenChange={open => { if (!open) leave(); }}>
      <DialogPanel title="Run analysis" className="grid content-start gap-4" submit={run}
        text={`${latest ? `The last analysis found ${countText(latest)}. ` : ''}Names, comments and marks stay, and functions you removed stay away.`}
        actions={<>
          <p role="status" className="mr-auto min-w-0 flex-1 text-xs max-sm:basis-full text-ink-2">{running ? 'An analysis is running.' : waiting ? 'Starts when the engine is free, also after you close this.' : text}</p>
          <Button type="button" variant="outline" onClick={leave}>{waiting ? 'Close' : 'Cancel'}</Button>
          <Button type="submit" disabled={!ready}>Run analysis</Button>
        </>}>
        <fieldset className="grid gap-2">
          <legend className="sr-only">What to run</legend>
          {stages.map((id, i) => (
            <Check key={id} {...option(i + 1)} label={`${depths[id].name} (${id})`}
              hint={`${depths[id].cost} ${i ? 'Adds' : 'Finds'} ${depths[id].adds}. ${runs[id] ? lastRun(runs[id]) : i < depth ? '' : 'Not run yet.'}`} />
          ))}
          <Check {...option(0)} label="Single passes" hint="Only the parts you choose, on the whole file or in a range." />
        </fieldset>
        {alone && <>
          <fieldset className="grid gap-2 border-t border-rule pt-3">
            <legend className="sr-only">Passes</legend>
            {passIds.map(id => (
              <Check key={id} label={`${passes[id].name} (${id})`} hint={<>{passes[id].adds} {runs[id] && lastRun(runs[id])}</>} checked={chosen.includes(id)}
                onChange={event => setChosen(event.target.checked ? [...chosen, id] : chosen.filter(other => other !== id))} />
            ))}
          </fieldset>
          <div className="grid gap-x-3 gap-y-1 border-t border-rule pt-3 sm:grid-cols-2">
            <Field label="From address">{props => <Input className="font-mono" autoComplete="off" autoCapitalize="none" spellCheck={false} value={from} onChange={event => setFrom(event.target.value)} {...props} />}</Field>
            <Field label="To address (exclusive)">{props => <Input className="font-mono" autoComplete="off" autoCapitalize="none" spellCheck={false} value={to} onChange={event => setTo(event.target.value)} {...props} />}</Field>
            <p className="text-xs text-ink-2 sm:col-span-2">
              A range limits {passIds.filter(id => passes[id].range).join(', ')}. Functions that its code calls can start outside. Leave it empty for the whole file.
            </p>
          </div>
        </>}
        {refusal && <p role="alert" className="text-danger">{refusal}</p>}
      </DialogPanel>
    </Dialog>
  );
}

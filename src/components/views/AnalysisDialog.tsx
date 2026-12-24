import { useLayoutEffect, useReducer, useState, type FormEvent } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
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
  const ready = plan && !running;

  function run(event: FormEvent) {
    event.preventDefault();
    if (!plan) return;
    setRefusal('');
    let started = false;
    const stop = instance.onJob(() => {
      stop();
      started = true;
      close();
    });
    start(plan).catch((error: unknown) => {
      stop();
      if (started) report(error);
      else setRefusal(error instanceof Error ? error.message : String(error));
    });
  }

  // the dialog focuses the first control that tab can reach, which has to be the chosen one.
  const option = (value: number) => ({ type: 'radio', name: 'analysis', checked: choice === value,
    tabIndex: choice === value ? 0 : -1, onChange: () => setChoice(value) });

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Run analysis</DialogTitle>
          <DialogDescription>
            {latest ? `The last analysis found ${countText(latest)}. ` : ''}Names, comments and marks stay, and functions you removed stay away.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3 text-sm" onSubmit={run}>
          <fieldset className="space-y-2">
            <legend className="sr-only">What to run</legend>
            {stages.map((id, i) => (
              <label key={id} className="flex items-baseline gap-2">
                <input {...option(i + 1)} />
                <span>
                  <span className="font-medium">{depths[id].name} ({id})</span>
                  <span className="block text-xs text-muted-foreground">
                    {depths[id].cost} {i ? 'Adds' : 'Finds'} {depths[id].adds}. {runs[id] ? lastRun(runs[id]) : i < depth ? '' : 'Not run yet.'}
                  </span>
                </span>
              </label>
            ))}
            <label className="flex items-baseline gap-2">
              <input {...option(0)} />
              <span>
                <span className="font-medium">Single passes</span>
                <span className="block text-xs text-muted-foreground">Only the parts you choose, on the whole file or in a range.</span>
              </span>
            </label>
          </fieldset>
          {alone && <>
            <fieldset className="space-y-1.5 rounded border border-border p-3">
              <legend className="sr-only">Passes</legend>
              {passIds.map(id => (
                <label key={id} className="flex items-baseline gap-2">
                  <input type="checkbox" checked={chosen.includes(id)} onChange={event =>
                    setChosen(event.target.checked ? [...chosen, id] : chosen.filter(other => other !== id))} />
                  <span>
                    {passes[id].name} ({id})
                    <span className="block text-xs text-muted-foreground">{passes[id].adds} {runs[id] && lastRun(runs[id])}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-end gap-2 text-xs">
              <label>From address
                <Input className="h-8 w-40 font-mono" value={from} onChange={event => setFrom(event.target.value)} />
              </label>
              <label>To address (exclusive)
                <Input className="h-8 w-40 font-mono" value={to} onChange={event => setTo(event.target.value)} />
              </label>
              <p className="basis-full text-muted-foreground">
                A range limits {passIds.filter(id => passes[id].range).join(', ')}. Functions that its code calls can start outside. Leave it empty for the whole file.
              </p>
            </div>
          </>}
          {refusal && <p role="alert" className="text-destructive">{refusal}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="min-w-0 flex-1 text-xs text-muted-foreground">{running ? 'An analysis is running.' : text}</p>
            <Button size="sm" type="submit" disabled={!ready}>Run analysis</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

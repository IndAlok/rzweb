import { memo, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import type { Places } from '@/lib/assistant/answerText';
import type { Pause } from '@/lib/assistant/ask';
import { ROUNDS, usedText, type Question, type Step } from '@/lib/assistant/talk';
import type { ToolCall, ToolResult } from '@/lib/assistant/types';
import type { Address } from '@/lib/rizin/analysisModel';
import { visibleLines, visibleText } from '@/lib/visibleText';
import { AnswerText } from './AnswerText';

const states: Record<Step['state'], string> = { waiting: 'waits', running: 'runs', done: 'done', failed: 'failed', stopped: 'stopped' };
const seconds = (time: number) => time < 1000 ? `${Math.max(1, Math.round(time))} ms` : `${(time / 1000).toFixed(1)} s`;

function ToolRow({ call, step, result }: { call: ToolCall; step: Step; result?: ToolResult }) {
  const [open, setOpen] = useState(false);
  const given = call.args ? Object.entries(call.args).map(([name, value]) => `${name} ${typeof value === 'string' ? value : JSON.stringify(value)}`).join(', ') : call.text;
  const box = 'max-h-80 overflow-auto whitespace-pre-wrap border border-rule p-2 font-mono text-xs [overflow-wrap:anywhere]';
  return (
    <details data-tool={call.name} data-state={step.state} className="text-xs" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-default py-0.5 pointer-coarse:py-3">
        <span className="inline-flex max-w-[calc(100%-1.5rem)] items-baseline gap-2 align-top">
          <span className="shrink-0 font-mono">{visibleText(call.name)}</span>
          <span className="min-w-0 truncate font-mono text-ink-3">{visibleText(given)}</span>
          <span className={step.state === 'failed' ? 'shrink-0 text-danger' : 'shrink-0 text-ink-2'}>{states[step.state]}{step.time !== undefined && ` ${seconds(step.time)}`}</span>
        </span>
      </summary>
      {open && <div className="space-y-1 py-1 pl-4">
        <p className="text-ink-2">Asked for</p>
        <pre tabIndex={0} aria-label={'Asked of ' + call.name} className={box}>{visibleLines(call.text || '{}')}</pre>
        <p className="text-ink-2">Returned to the model</p>
        <pre tabIndex={0} aria-label={'Returned by ' + call.name} className={box}>{result ? visibleLines(result.text) : 'Nothing yet.'}</pre>
      </div>}
    </details>
  );
}

function PauseNote({ until, problem }: Pause) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  return <p className="text-ink-2">{problem.message} Asks again in {Math.max(0, Math.ceil((until - now) / 1000))} s.</p>;
}

interface Props {
  question: Question;
  places: Places;
  open: (address: Address) => void;
  running: boolean;
  pause: Pause | null;
  // only for the last question.
  again?: () => void;
  fresh: () => void;
  settings: () => void;
}

export const QuestionLog = memo(function QuestionLog({ question, places, open, running, pause, again, fresh, settings }: Props) {
  const { text, turns, steps, draft, end, problem, refusal, usage, to } = question;
  let call = 0;
  const more = (label: string) => again && <Button variant="outline" size="sm" onClick={again}>{label}</Button>;
  const note = (words: ReactNode, ...actions: ReactNode[]) => <div className="space-y-2">
    <p className="[overflow-wrap:anywhere]">{words}</p>
    {actions.some(Boolean) && <div className="flex flex-wrap gap-2">{actions.map((action, at) => action && <span key={at}>{action}</span>)}</div>}
  </div>;
  const newOne = <Button variant="outline" size="sm" onClick={fresh}>New conversation</Button>;
  const toSettings = <Button variant="outline" size="sm" onClick={settings}>Assistant settings</Button>;
  return (
    <article data-end={end ?? 'running'} className="space-y-2 border-b border-rule px-3 py-3">
      <h3 className="whitespace-pre-wrap font-semibold [overflow-wrap:anywhere]">{text}</h3>
      {turns.map((turn, at) => {
        if (turn.role === 'results') return null;
        const next = turns[at + 1], results = next?.role === 'results' ? next.results : [];
        return <div key={at} className="space-y-1">
          {turn.text.trim() && <AnswerText text={turn.text} places={places} open={open} />}
          {turn.calls.map((asked, place) => <ToolRow key={place} call={asked} step={steps[call++] ?? { state: 'stopped' }} result={results.find(({ id }) => id === asked.id)} />)}
        </div>;
      })}
      {draft?.text && <AnswerText text={draft.text} places={places} open={open} />}
      {running && (pause ? <PauseNote {...pause} /> : !steps.some(({ state }) => state === 'running') && !draft?.text
        && <p className="text-ink-2">{draft?.call ? `Asks for ${draft.call}…` : draft ? 'Thinks…' : `Waits for ${to.name}…`}</p>)}
      {end === 'problem' && problem && <div role="alert">
        {note(problem.message, ['key', 'credit', 'model'].includes(problem.kind) && toSettings, problem.kind === 'long' ? newOne : more('Ask again'))}
        {problem.detail && <p className="mt-1 text-xs text-ink-2 [overflow-wrap:anywhere]">{to.name} says: {visibleText(problem.detail)}</p>}
      </div>}
      {end === 'refused' && note(<>{to.name} has refused this question{refusal?.security ? ', because it takes it for a security risk' : ''}. {refusal?.text && visibleText(refusal.text)} The next question is asked without it.</>)}
      {end === 'length' && note('The answer reached its largest length and ends here. Ask for the rest, or for a shorter answer.')}
      {end === 'long' && note('This conversation is as long as the model can read. Begin a new one.', newOne)}
      {end === 'empty' && note('The model has answered without a text.', more('Ask again'))}
      {end === 'stopped' && note('Stopped.', more('Go on'))}
      {end === 'rounds' && note(`The model has looked at the program ${ROUNDS} times and is not done yet. Should it go on?`, more('Go on'))}
      {end && usage.input + usage.output > 0 && <p className="text-xs text-ink-2">{to.model}, {usedText(usage)}</p>}
    </article>
  );
});

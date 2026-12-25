import { memo, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { useStill } from '@/hooks';
import type { Places } from '@/lib/assistant/answerText';
import type { Pause } from '@/lib/assistant/ask';
import { ROUNDS, usedText, type Decision, type Need, type Question, type Step } from '@/lib/assistant/talk';
import type { Address } from '@/lib/rizin/analysisModel';
import { decidedText, visibleText } from '@/lib/visibleText';
import { AnswerText } from './AnswerText';
import { ToolRow } from './ToolRow';

export interface Permission {
  decide(decision: Decision): void;
  // for the whole conversation.
  allow(need: Need): void;
}

function Proposal({ step: { state, needs, change, undone }, permission }: { step: Step; permission?: Permission }) {
  const asks = state === 'asks' && permission;
  const ready = useStill(asks ? change : undefined);
  if (!change) return null;
  // the words are those of the log, which only holds what was done.
  const label = state === 'done' ? undone ? 'Taken back' : 'Done' : ['waiting', 'asks', 'running'].includes(state) ? 'Proposed' : 'Not done';
  const side = (label: string, text: string) => <div className="flex gap-2">
    <dt className="w-20 shrink-0 text-ink-2">{label}</dt>
    <dd className="max-h-40 min-w-0 overflow-auto whitespace-pre-wrap font-mono [overflow-wrap:anywhere]">{text ? decidedText(text) : <span className="font-sans text-ink-2">nothing</span>}</dd>
  </div>;
  return (
    <div role={asks ? 'group' : undefined} aria-label={asks ? 'Proposed change' : undefined} className="space-y-1 border-l-2 border-rule py-1 pl-3 text-xs">
      <dl className="space-y-0.5">
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 text-ink-2">{label}</dt>
          <dd className="max-h-40 min-w-0 overflow-auto [overflow-wrap:anywhere]">{visibleText(change.text)}</dd>
        </div>
        {change.before !== undefined && side('Before', change.before)}
        {change.after !== undefined && side('After', change.after)}
      </dl>
      {asks && <>
        {needs === 'commands' && <p className="text-ink-2">Commands of Rizin are off until you allow them. One that changes the program still asks.</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          {needs === 'changes' && <Button size="sm" disabled={!ready} onClick={() => asks.decide('apply')}>Apply</Button>}
          <Button variant="outline" size="sm" disabled={!ready} onClick={() => asks.decide('skip')}>Skip</Button>
          <Button variant="outline" size="sm" disabled={!ready} onClick={() => asks.allow(needs!)}>Allow {needs} in this conversation</Button>
        </div>
      </>}
    </div>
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
  // only while it is answered.
  permission?: Permission;
  // only while nothing else was changed after it.
  takeBack?: () => void;
  // only for the last question.
  again?: () => void;
  fresh: () => void;
  settings: () => void;
}

export const QuestionLog = memo(function QuestionLog({ question, places, open, running, pause, permission, takeBack, again, fresh, settings }: Props) {
  const { text, turns, steps, draft, end, problem, refusal, usage, to } = question;
  const made = steps.filter(({ state, change }) => state === 'done' && change), changes = made.filter(({ undone }) => !undone).length;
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
          {turn.calls.map((asked, place) => {
            const step: Step = steps[call++] ?? { state: 'stopped' };
            return <div key={place}>
              <ToolRow {...asked} state={step.state} time={step.time} result={results.find(({ id }) => id === asked.id)?.text} to="the model" />
              <Proposal step={step} permission={permission} />
            </div>;
          })}
        </div>;
      })}
      {draft?.text && <AnswerText text={draft.text} places={places} open={open} />}
      {running && (pause ? <PauseNote {...pause} /> : !steps.some(({ state }) => state === 'running' || state === 'asks') && !draft?.text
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
      {end && made.length > changes && <p>{changes ? 'The changes before them were taken back.' : made.length === 1 ? 'The change was taken back.' : 'The changes were taken back.'}</p>}
      {end && changes > 0 && note(`${changes === 1 ? '1 change was' : `${changes} changes were`} made. The project history has ${changes === 1 ? 'it' : 'them'}.`,
        takeBack && <Button variant="outline" size="sm" onClick={takeBack}>Undo {changes === 1 ? 'the change' : 'all of them'}</Button>)}
      {end && usage.input + usage.output > 0 && <p className="text-xs text-ink-2">{to.model}, {usedText(usage)}</p>}
    </article>
  );
});

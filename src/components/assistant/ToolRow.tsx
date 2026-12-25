import { useState } from 'react';
import { visibleLines, visibleText } from '@/lib/visibleText';

const states = { waiting: 'waits', asks: 'waits for you', running: 'runs', done: 'done', failed: 'failed', refused: 'refused', skipped: 'skipped', stopped: 'stopped' };
const seconds = (time: number) => time < 1000 ? `${Math.max(1, Math.round(time))} ms` : `${(time / 1000).toFixed(1)} s`;

export function ToolRow({ name, args, text, state, time, result, to }: {
  name: string;
  args?: Record<string, unknown>;
  // the arguments as they were sent.
  text: string;
  state: keyof typeof states;
  time?: number;
  result?: string;
  // who gets the result.
  to: string;
}) {
  const [open, setOpen] = useState(false);
  const given = args ? Object.entries(args).map(([name, value]) => `${name} ${typeof value === 'string' ? value : JSON.stringify(value)}`).join(', ') : text;
  const box = 'max-h-80 overflow-auto whitespace-pre-wrap border border-rule p-2 font-mono text-xs [overflow-wrap:anywhere]';
  return (
    <details data-tool={name} data-state={state} className="text-xs" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-default py-0.5 pointer-coarse:py-3">
        <span className="inline-flex max-w-[calc(100%-1.5rem)] items-baseline gap-2 align-top">
          <span className="shrink-0 font-mono">{visibleText(name)}</span>
          <span className="min-w-0 truncate font-mono text-ink-3">{visibleText(given)}</span>
          <span className={state === 'failed' ? 'shrink-0 text-danger' : 'shrink-0 text-ink-2'}>{states[state]}{time !== undefined && ` ${seconds(time)}`}</span>
        </span>
      </summary>
      {open && <div className="space-y-1 py-1 pl-4">
        <p className="text-ink-2">Asked for</p>
        <pre tabIndex={0} aria-label={'Asked of ' + name} className={box}>{visibleLines(text || '{}')}</pre>
        <p className="text-ink-2">Returned to {to}</p>
        <pre tabIndex={0} aria-label={'Returned by ' + name} className={box}>{result === undefined ? 'Nothing yet.' : visibleLines(result)}</pre>
      </div>}
    </details>
  );
}

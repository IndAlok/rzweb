import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { useFocusBack } from '@/hooks';
import { allow, decide, useLinks, type LinkCall } from '@/lib/link/links';
import { visibleLines, visibleText } from '@/lib/visibleText';

// a click that was meant for something else must not agree to a call that has just come up.
const STILL = 500;

function Question({ tab, client, call, others, file, inside }: { tab: string; client: string; call: LinkCall; others: number; file?: string; inside: boolean }) {
  const [ready, setReady] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useFocusBack(box, !inside);
  useEffect(() => { const timer = setTimeout(() => setReady(true), STILL); return () => clearTimeout(timer); }, []);
  const given = Object.entries(call.args);
  return (
    <div ref={box} data-asks={call.name} className="flex flex-wrap items-end gap-x-6 gap-y-2 px-3 py-2">
      <div className="min-w-0 flex-[1_1_20rem]">
        <p className="[overflow-wrap:anywhere]">{visibleText(client)} wants to {call.effect === 'raw' ? 'run commands with' : 'use'} <span translate="no" className="font-mono">{visibleText(call.name)}</span>
          {file && <> in <span translate="no">{visibleText(file)}</span></>}{others > 0 && <span className="text-ink-2">, {others} more {others === 1 ? 'waits' : 'wait'}</span>}</p>
        {given.length > 0 && <dl tabIndex={0} aria-label={'Asked of ' + call.name} className="mt-1 max-h-[24vh] overflow-y-auto font-mono text-xs">
          {given.map(([name, value]) => <div key={name} className="flex gap-3">
            <dt className="shrink-0 text-ink-2">{visibleText(name)}</dt>
            <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{visibleLines(typeof value === 'string' ? value : JSON.stringify(value, null, 1))}</dd>
          </div>)}
        </dl>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!ready} onClick={() => decide(tab, call.id, false)}>Refuse</Button>
        <Button size="sm" variant="outline" disabled={!ready} onClick={() => allow(tab, call.effect === 'raw' ? 'raw' : 'changes', true)}>{call.effect === 'raw' ? 'Allow all commands' : 'Allow all changes'}</Button>
        <Button size="sm" disabled={!ready} onClick={() => decide(tab, call.id, true)}>Allow</Button>
      </div>
    </div>
  );
}

// the first call that waits for the person, of one tab in its dialog or of all above the status line. it never takes the focus, and no message covers it.
export function LinkQuestions({ tab, current, nameOf }: { tab?: string; current?: string | null; nameOf?: (tab: string) => string }) {
  const links = useLinks();
  const waiting = Object.entries(links).flatMap(([id, link]) => tab && tab !== id ? []
    : link?.calls.flatMap(call => call.state === 'asks' ? [{ id, client: link.client?.name ?? 'The AI client', call }] : []) ?? []);
  const first = waiting[0];
  return (
    <section aria-label="Question of the AI client" aria-live="polite" data-pane={first && !tab ? '' : undefined} className="shrink-0">
      {first && <div className={tab ? 'mb-4 border border-edge' : 'relative z-30 border-t border-edge bg-raised'}>
        <Question key={`${first.id} ${first.call.id}`} tab={first.id} client={first.client} call={first.call} others={waiting.length - 1} inside={!!tab}
          file={first.id === (tab ?? current) ? undefined : nameOf?.(first.id)} />
      </div>}
    </section>
  );
}

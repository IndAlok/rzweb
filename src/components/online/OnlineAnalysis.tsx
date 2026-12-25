import { useRef, useState } from 'react';
import { Button, Check, Dialog, DialogPanel, Progress } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { analyzeOnline, type OnlineProgress, type OnlineResult } from '@/lib/server/analysis';
import { onlineServer } from '@/lib/server/client';
import { formatSize } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores';
import { countText, depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';

interface Props {
  instance: RizinInstance;
  // the project has the result now.
  onTaken: (result: OnlineResult) => void;
  close: () => void;
}

function progressText(now: OnlineProgress) {
  switch (now.state) {
    case 'sending': return `Sending ${formatSize(now.size)}…`;
    case 'waiting': return now.place > 1 ? `Waiting. Place ${now.place} in the line.` : 'Next in the line.';
    case 'running': return now.message;
    case 'silent': return 'The server does not answer at the moment. Trying again…';
  }
}

// for phones and weak computers: the same engine on the server, and the result comes back into this project.
export function OnlineAnalysis({ instance, onTaken, close }: Props) {
  const { depth: reached, wanted } = instance.analyzed;
  const usual = useSettingsStore(state => state.analysisDepth);
  const [depth, setDepth] = useState(() => Math.max(reached, wanted) || usual);
  const [now, setNow] = useState<OnlineProgress | null>(null);
  const [result, setResult] = useState<OnlineResult | null>(null);
  const [problem, setProblem] = useState('');
  const stop = useRef<AbortController>(null);
  const send = useRef<HTMLButtonElement>(null);

  const run = async () => {
    if (stop.current) return;
    const { signal } = stop.current = new AbortController();
    setProblem('');
    setNow({ state: 'waiting', place: 1 });
    try {
      const found = await analyzeOnline(instance, { depth, again: depth <= reached }, { signal, onProgress: next => { if (!signal.aborted) setNow(next); } });
      onTaken(found);
      setResult(found);
    } catch (error) {
      if (!signal.aborted) setProblem(reasonOf(error));
    } finally {
      stop.current = null;
      setNow(null);
    }
  };
  const leave = () => {
    stop.current?.abort();
    close();
  };

  if (result) return (
    <Dialog open onOpenChange={close}>
      <DialogPanel width="sm" title="Analyzed on the online server" actions={<Button onClick={close}>Close</Button>}
        text={<span role="status">Found {countText({ ...result, coverage: result.coverage ?? null })}. {result.deleted ? 'The server has deleted the program and the result.' : 'The server deletes the program and the result by itself within minutes.'}</span>}>
        {!result.complete && <p>Only the first stages fit into the time that the server gives to one program. Run analysis in the Analysis menu does the rest in this browser.</p>}
      </DialogPanel>
    </Dialog>
  );
  if (now) return (
    <Dialog open onOpenChange={leave}>
      <DialogPanel width="sm" title="Analyzing on the online server" text={<span role="status">{progressText(now)}</span>}
        actions={<Button variant="outline" onClick={leave}>Stop</Button>}>
        {now.state === 'running' && <Progress label="Analysis on the online server" value={now.progress} max={1} />}
        <p className="mt-2 text-ink-2">Stop deletes the program there. This project waits for the result.</p>
      </DialogPanel>
    </Dialog>
  );
  return (
    <Dialog open onOpenChange={leave}>
      <DialogPanel title="Analyze on the online server?" focusFirst={send} submit={() => void run()}
        text="For phones and slow computers. The server uses the same engine, so it finds what this browser would find."
        actions={<><Button type="button" variant="outline" onClick={leave}>Cancel</Button><Button ref={send} type="submit">Send and analyze</Button></>}>
        <div className="grid grid-cols-1 gap-4">
          <fieldset>
            <legend className="sr-only">How deep</legend>
            {stages.map((id, at) => <Check key={id} type="radio" name="depth" checked={depth === at + 1} onChange={() => setDepth(at + 1)}
              label={<>{depths[id].name} (<span className="font-mono text-xs">{id}</span>)</>} hint={`${depths[id].cost} ${at ? 'Adds' : 'Finds'} ${depths[id].adds}.`} />)}
          </fieldset>
          <p className="max-w-prose text-ink-2">The program and its analysis go to {new URL(onlineServer()!).host}, without the name of the file and without your notes. Both are deleted there as soon as the result is here, when you stop, or within minutes when this page is gone.</p>
          {problem && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{problem}</p>}
        </div>
      </DialogPanel>
    </Dialog>
  );
}

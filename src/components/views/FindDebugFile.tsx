import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, DialogPanel, Field, Input, Progress } from '@/components/ui';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { formatSize } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores/settingsStore';
import { debugFilesAt, findDebug, limitNote, loadDebug, NoAnswer, serverAddress, tooLarge, usualServers, type DebugQuery, type FoundDebug } from '../../../mcp/src/symbolServers';

interface Props {
  rizin: RizinInstance;
  onFound: (file: File) => void;
  close: () => void;
}

interface Work {
  text: string;
  done?: number;
  size?: number | null;
}

const hostOf = (address: string) => new URL(address).host;
const checked = (text: string) => {
  try {
    return { server: serverAddress(text) };
  } catch (error) {
    return { wrong: reasonOf(error) };
  }
};

// asks a symbol server for the debug file of this build. every request needs a click here.
export function FindDebugFile({ rizin, onFound, close }: Props) {
  const { value: query, error } = useEngineData(rizin, 'debug query', 0, engine => engine.debugQuery());
  if (query) return <Ask rizin={rizin} query={query} onFound={onFound} close={close} />;
  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel width="sm" title="Find debug file" actions={<Button variant="outline" onClick={close}>Close</Button>}>
        {error ? <p role="alert" className="max-w-prose text-danger">{error}</p> : <p role="status">Reading the program…</p>}
      </DialogPanel>
    </Dialog>
  );
}

function Ask({ rizin, query, onFound, close }: Props & { query: DebugQuery }) {
  const usual = usualServers[query.kind];
  const [address, setAddress] = useState(useSettingsStore.getState().symbolServers[query.kind] ?? usual);
  const [found, setFound] = useState<FoundDebug | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [problem, setProblem] = useState<ReactNode>(null);
  const running = useRef<AbortController | null>(null);
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => () => running.current?.abort(), []);
  // an empty field is the usual server.
  const { server, wrong } = checked(address.trim() || usual);
  const loads = found && !tooLarge(found.size ?? 0);

  const run = async (task: (signal: AbortSignal) => Promise<void>) => {
    const control = running.current = new AbortController();
    setProblem(null);
    try {
      await task(control.signal);
    } catch (error) {
      if (!control.signal.aborted) setProblem(error instanceof NoAnswer && server ? <Unreachable server={server} query={query} /> : reasonOf(error));
    } finally {
      running.current = null;
      setWork(null);
    }
  };
  const submit = () => {
    if (running.current || !server) return;
    void run(async signal => {
      if (!found || !loads) {
        setFound(null);
        useSettingsStore.getState().setSymbolServer(query.kind, server === usual ? undefined : server);
        setWork({ text: `Asking ${hostOf(server)}… The first answer can take a minute.` });
        setFound(await findDebug(server, query, signal));
        return;
      }
      const show = (done: number, size: number | null) => setWork({ text: `Downloading ${formatSize(done)}${size ? ' of ' + formatSize(size) : ''}…`, done, size });
      show(0, found.size);
      const data = await loadDebug(found, signal, show);
      setWork({ text: 'Checking the file…' });
      await rizin.matchDebugFile(data);
      signal.throwIfAborted();
      onFound(new File([data as BlobPart], found.name));
    });
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel title="Find debug file" text="A symbol server can have the debug file of this very build. It is asked only when you press a button here." focusFirst={main} submit={submit}
        actions={<>
          <Button type="button" variant="outline" onClick={() => work ? running.current?.abort() : close()}>{work ? 'Stop' : 'Cancel'}</Button>
          <Button ref={main} type="submit" loading={!!work} disabled={!server}>{loads ? 'Download' : 'Look up'}</Button>
        </>}>
        <div className="grid grid-cols-1 gap-4">
          <Field label="Symbol server" problem={wrong}>{props => <Input {...props} type="url" inputMode="url" autoComplete="off" spellCheck={false} className="font-mono" placeholder={usual}
            readOnly={!!work} value={address} onChange={event => { setAddress(event.target.value); setFound(null); setProblem(null); }} />}</Field>
          {server && <div className="grid max-w-prose grid-cols-1 gap-1">
            <p className="[overflow-wrap:anywhere]">{hostOf(server)} gets {query.kind === 'elf' ? <>the build ID <Mono>{query.id}</Mono></>
              : <>the name <Mono>{query.name}</Mono> with the GUID and age <Mono>{query.id}</Mono></>} and nothing else of this program:</p>
            <p><Mono>{debugFilesAt(server, query)[0].address}</Mono></p>
          </div>}
          {found && <p className="max-w-prose [overflow-wrap:anywhere]">Found <Mono>{found.name}</Mono>, {found.size ? formatSize(found.size) : 'of a size that the server does not tell'}. {tooLarge(found.size ?? 0) ? limitNote : !found.size && limitNote}</p>}
          {work && <div className="grid grid-cols-1 gap-2">
            <p role="status">{work.text}</p>
            {!!work.size && <Progress label="Download" value={work.done} max={work.size} />}
          </div>}
          {problem && <div role="alert" className="max-w-prose text-danger [overflow-wrap:anywhere]">{problem}</div>}
        </div>
      </DialogPanel>
    </Dialog>
  );
}

const Mono = ({ children }: { children: string }) => <span translate="no" className="font-mono text-xs [overflow-wrap:anywhere]">{children}</span>;

// the browser does not tell the page which of these it was.
function Unreachable({ server, query }: { server: string; query: DebugQuery }) {
  return (
    <div className="grid grid-cols-1 gap-2">
      <p>This page got no answer from {hostOf(server)}. Either it is offline, or it does not answer web pages (those of Microsoft and Debian do not), or this site does not allow its address.</p>
      <p className="text-ink">Open the address in a new tab to download the file yourself, then use Attach debug file:</p>
      <ul className="grid grid-cols-1 gap-1 text-ink">
        {debugFilesAt(server, query).map(({ address, name }, i) => <li key={address}>
          <a className="underline underline-offset-2" href={address} target="_blank" rel="noreferrer"><Mono>{name}</Mono></a>{!!i && ', the compressed one that some servers have instead'}
        </li>)}
      </ul>
      <p className="text-ink">The local server can also download it, with the tool find_debug_file.</p>
    </div>
  );
}

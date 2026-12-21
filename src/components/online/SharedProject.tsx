import { useEffect, useRef, useState } from 'react';
import { useWork } from '@/components/file/Work';
import { Button, Dialog, DialogPanel } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import { noteShown } from '@/lib/failures';
import { getArtifact } from '@/lib/rizin/contextStore';
import { hashFile } from '@/lib/rizin/fileImport';
import { readProject, type ProjectBundle } from '@/lib/rizin/projectBundle';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { fetchShared, readShareLink, type SharedProject as Shared } from '@/lib/server/sharing';
import { formatSize } from '@/lib/utils/format';
import { isLarge } from '../../../mcp/src/revisionImage';
import { projectName } from '../../../mcp/src/names';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';

interface Props {
  hash: string;
  onOpen: (bundle: ProjectBundle, from: string) => void;
  close: () => void;
}

export function SharedProject({ hash, onOpen, close }: Props) {
  const [shared, setShared] = useState<Shared | null>(null);
  const [known, setKnown] = useState(false);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const reading = useWork('Checking the file');

  const failed = (error: unknown) => {
    noteShown('shared-link', error);
    setProblem(reasonOf(error));
  };

  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    void (async () => {
      const found = await fetchShared(readShareLink(hash)!, signal);
      const stored = !!await getArtifact(found.hash).catch(() => undefined);
      if (signal.aborted) return;
      setKnown(stored);
      setShared(found);
    })().catch(error => { if (!signal.aborted) failed(error); });
    return () => stop.abort();
  }, [hash, attempt]);

  const open = async (file?: File) => {
    const { data, hash: wanted, name } = shared!;
    setProblem('');
    await reading.run('Reading ' + (file?.name ?? name), async (signal, report) => {
      if (file && (file.size !== shared!.size || await hashFile(file, { signal, onProgress: done => report(done, file.size) }) !== wanted))
        throw new Error(`${file.name} is another file. This project needs the one with ${shared!.size.toLocaleString('en-US')} bytes and the SHA-256 below.`);
      const bundle = await readProject(data, async () => !file ? (await getArtifact(wanted))?.data
        : isLarge(file) ? { size: file.size } : new Uint8Array(await file.arrayBuffer()));
      if (file && !bundle!.binary) bundle!.original = file;
      signal.throwIfAborted();
      onOpen(bundle!, 'a shared link');
      close();
    }).catch(failed);
  };

  if (!shared) return (
    <Dialog open onOpenChange={close}>
      <DialogPanel width="sm" title={problem ? 'Could not open the link' : 'Opening a shared project'}
        text={problem ? undefined : <span role="status">Fetching it from the online server…</span>}
        actions={<><Button variant="outline" onClick={close}>Close</Button>{problem && <Button onClick={() => { setProblem(''); setAttempt(attempt + 1); }}>Try again</Button>}</>}>
        {problem && <p role="alert" className="[overflow-wrap:anywhere]">{problem}</p>}
      </DialogPanel>
    </Dialog>
  );
  const { name, size, hash: sha256, depth, functions, comments, bookmarks, notes, until } = shared;
  const facts: [string, string][] = [
    ['Size', `${formatSize(size)} (${size.toLocaleString('en-US')} bytes)`],
    ['Analysis', depth ? depths[stages[depth - 1]].name : 'None'],
    ['Functions', functions.toLocaleString('en-US')], ['Comments', comments.toLocaleString('en-US')], ['Bookmarks', bookmarks.toLocaleString('en-US')],
    ['Link ends', until.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })],
  ];
  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel title={<>Shared project <span translate="no"><VisibleText text={projectName(name)} /></span></>}
        text={known ? 'The program is in your library. Nothing of the shared project is stored until you open it.'
          : 'The link does not hold the program. Choose the same file on this device. It is not sent anywhere.'}
        actions={<><Button variant="outline" onClick={close}>Cancel</Button>{known ? <Button onClick={() => void open()}>Open</Button> : <Button onClick={() => input.current?.click()}>Choose the file</Button>}</>}>
        <div className="grid grid-cols-1 gap-3">
          {problem && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{problem}</p>}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
            {facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-ink-2">{label}</dt><dd>{value}</dd></div>)}
            <dt className="text-ink-2">SHA-256</dt><dd translate="no" className="font-mono text-xs [overflow-wrap:anywhere]">{sha256}</dd>
          </dl>
          {notes && <section><h3 className="text-ink-2">Notes</h3><p translate="no" className="max-h-40 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{notes}</p></section>}
        </div>
        <input ref={input} type="file" aria-label="File of the shared project" className="hidden" onChange={event => {
          const [file] = event.target.files ?? [];
          event.target.value = '';
          if (file) void open(file);
        }} />
        {reading.view}
      </DialogPanel>
    </Dialog>
  );
}

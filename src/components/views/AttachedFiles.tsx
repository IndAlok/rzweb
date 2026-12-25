import { useState } from 'react';
import { Button } from '@/components/ui';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { FilesChange, ListedFile, NewFile } from '@/lib/rizin/sessionFiles';
import { downloadBytes } from '@/lib/utils/download';
import { formatSize } from '@/lib/utils/format';
import type { CompanionRecords } from '../../../mcp/src/elfCompanion';
import { wholeFileBytes } from '../../../mcp/src/fileBytes';
import { debugFile } from '../../../mcp/src/projectFiles';
import { ChooseFiles } from './ChooseFiles';
import { SourceChoice } from './SourceText';

const step = 50;
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

async function bytesOf(file: File) {
  if (file.size > wholeFileBytes) throw new Error(`${file.name} is larger than 100 MiB. Open a library of that size as a project of its own and link it in the Libraries table.`);
  return new Uint8Array(await file.arrayBuffer());
}

interface Props {
  rizin: RizinInstance;
  projectId: string;
  files: ListedFile[];
  companion: CompanionRecords | null;
  withRecords: boolean;
  onWithRecords: (on: boolean) => void;
  // records of an earlier version, without the file that they came from.
  onForget: () => void;
  onOpen: (file: File) => void;
  onAnalyzeAgain: () => void;
}

export function AttachedFiles({ rizin, projectId, files, companion, withRecords, onWithRecords, onForget, onOpen, onAnalyzeAgain }: Props) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(step);
  const debug = debugFile(files);
  const raw = !!rizin.currentFile?.target;
  const { value: note } = useEngineData(rizin, 'debug note', 0, engine => engine.debugNote(), !raw && !debug);
  const missing = files.filter(({ stored }) => !stored).length;

  async function work(text: string, task: () => Promise<unknown>) {
    setBusy(text);
    setError('');
    try {
      await task();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy('');
    }
  }
  const change = (text: string, next: () => Promise<FilesChange>) => work(text, async () => rizin.projectFiles(await next()));
  const read = (chosen: File[], role?: NewFile['role']) => change('Adding ' + (chosen.length === 1 ? chosen[0].name : `${chosen.length} files`) + '…',
    async () => ({ add: await Promise.all(chosen.map(async file => ({ path: file.name, role, data: await bytesOf(file) }))) }));
  const withBytes = (file: ListedFile, use: (data: Uint8Array | Blob) => void) => work('Reading ' + file.path + '…', async () => {
    const data = await rizin.projectFile(file.sha256);
    if (!data) throw new Error('The bytes of this file are not stored here.');
    use(data);
  });

  const identity = companion && <span title={companion.identity.buildId ?? undefined}>Verified {companion.identity.source}</span>;
  const records = companion && <label>
    <input type="checkbox" checked={withRecords} onChange={event => onWithRecords(event.target.checked)} /> Show companion records
  </label>;
  return (
    <section aria-label="Files of this project" className="space-y-1 border-b px-3 py-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-muted-foreground">
          {files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} beside the program` : 'Libraries, sources and a debug file can stay with this project.'}
          {!!missing && `, ${missing} without its bytes`}
        </span>
        <ChooseFiles label="Add files" multiple disabled={!!busy} onFiles={chosen => void read(chosen)}>Add files</ChooseFiles>
        {!raw && <ChooseFiles label="Debug file" disabled={!!busy}
          title="An ELF debug file, a PDB, or the file in Contents/Resources/DWARF of a .dSYM folder"
          onFiles={chosen => void read(chosen, 'debug')}>Attach debug file</ChooseFiles>}
        {!raw && <SourceChoice rizin={rizin} projectId={projectId} files={files} />}
      </div>
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {companion && !debug && <p className="flex flex-wrap items-center gap-2">
        <span className="break-all">{companion.fileName}</span> {identity} {records}
        <span className="text-muted-foreground">Only its records are kept. Attach the file again to analyze with it.</span>
        <button className="underline" onClick={onForget}>Remove records</button>
      </p>}
      {!!files.length && <ul className="max-h-48 overflow-auto">
        {files.slice(0, limit).map(file => (
          <li key={file.path} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-0.5">
            <span className="break-all">{file.path}</span>
            <span className="text-muted-foreground" title={'SHA-256 ' + file.sha256}>
              {file.role} · {formatSize(file.size)} · {file.stored ? file.sha256.slice(0, 12) : 'its bytes are not stored here, SHA-256 ' + file.sha256}
            </span>
            {file === debug && <>{identity} {records}</>}
            <span className="ml-auto flex gap-2">
              {file.stored ? <>
                {file !== debug && <button className="underline" disabled={!!busy} aria-label={'Open ' + file.path}
                  onClick={() => void withBytes(file, data => onOpen(new File([data as BlobPart], nameOf(file.path))))}>Open</button>}
                <button className="underline" disabled={!!busy} aria-label={'Download ' + file.path}
                  onClick={() => void withBytes(file, data => downloadBytes(data, nameOf(file.path)))}>Download</button>
              </> : <ChooseFiles label={'Choose ' + file.path} disabled={!!busy}
                onFiles={([chosen]) => void change('Checking ' + chosen.name + '…', async () => ({ found: await bytesOf(chosen) }))}>
                Choose file
              </ChooseFiles>}
              <button className="underline" disabled={!!busy} aria-label={'Remove ' + file.path}
                onClick={() => void change('Removing ' + file.path + '…', async () => ({ remove: file.path }))}>Remove</button>
            </span>
          </li>
        ))}
        {files.length > limit && <li><Button size="sm" variant="outline" onClick={() => setLimit(limit + step)}>Show more</Button></li>}
      </ul>}
      {!debug && note && <p className="break-all text-muted-foreground">{note}</p>}
      {debug?.stored && !debug.late && !Object.keys(rizin.analyzed.runs).length &&
        <p className="text-muted-foreground">The first analysis takes the names and types of the debug file.</p>}
      {debug?.stored && debug.late && <p className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">The debug file came after other work in this project. Its names, types and variables need a new analysis.</span>
        <Button size="sm" variant="outline" disabled={!!busy} onClick={onAnalyzeAgain}>Analyze again with this debug file</Button>
      </p>}
    </section>
  );
}

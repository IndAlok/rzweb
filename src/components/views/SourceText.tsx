import { useEffect, useState } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { sourceWindow } from '@/lib/rizin/records';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { attachSources, findSources, sourceFile, type SourcePick } from '@/lib/rizin/sources';
import type { SourceLine, SourceMatch } from '../../../mcp/src/sourceLines';
import { ChooseFiles } from './ChooseFiles';

interface ProjectProps {
  rizin: RizinInstance;
  projectId: string;
  files: ListedFile[];
}

interface Question {
  matches: SourceMatch[];
  chosen: File[];
}

const settled = ({ found, nameOnly }: SourceMatch) => found.length === 1 && !nameOnly;

// takes the text of source files from the user's disk. at is the one file that is asked for.
export function SourceChoice({ rizin, projectId, files, at }: ProjectProps & { at?: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [question, setQuestion] = useState<Question>();
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(new Map());

  async function work(task: () => Promise<string>) {
    setBusy(true);
    setMessage('');
    try {
      setMessage(await task());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  const attach = async (picks: SourcePick[], chosen: File[]) => {
    await attachSources(rizin, picks, chosen);
    setQuestion(undefined);
    return picks.length === 1 ? 'Attached 1 source file.' : `Attached ${picks.length} source files.`;
  };
  const search = (chosen: File[]) => work(async () => {
    const { paths, matches } = await findSources(rizin, projectId, files, chosen);
    if (!matches.length) return paths.length ? 'This folder has none of the source files.' : 'The debug information names no source files.';
    if (matches.every(settled)) return attach(matches.map(({ wanted, found }) => ({ wanted, from: found[0] })), chosen);
    setPicked(new Map(matches.map(({ wanted, found }) => [wanted, found.length === 1 ? found[0] : ''])));
    setQuestion({ matches, chosen });
    return '';
  });
  const picks = Array.from(picked, ([wanted, from]) => ({ wanted, from })).filter(({ from }) => from);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {at && <ChooseFiles label={'Source text of ' + at} disabled={busy}
          onFiles={([file]) => void work(() => attach([{ wanted: at, from: file.webkitRelativePath || file.name }], [file]))}>Choose file</ChooseFiles>}
        <ChooseFiles label="Source folder" folder disabled={busy} onFiles={chosen => void search(chosen)}>Attach source folder</ChooseFiles>
        {message && <span role="status">{message}</span>}
      </div>
      {question && <div role="group" aria-label="Check source files" className="space-y-2 rounded border p-2">
        <p>Several files fit, or only the name is the same. Check what belongs together.</p>
        <ul className="max-h-48 space-y-1 overflow-auto">
          {question.matches.filter(match => !settled(match)).map(({ wanted, found }) => (
            <li key={wanted} className="flex flex-wrap items-center gap-2">
              <span className="break-all">{wanted}</span>
              <select aria-label={'File for ' + wanted} className="max-w-full rounded border bg-background p-1" value={picked.get(wanted)}
                onChange={event => setPicked(new Map(picked).set(wanted, event.target.value))}>
                <option value="">Leave out</option>
                {found.map(path => <option key={path} value={path}>{path}</option>)}
              </select>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy || !picks.length} onClick={() => void work(() => attach(picks, question.chosen))}>
            Attach {picks.length} {picks.length === 1 ? 'file' : 'files'}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setQuestion(undefined)}>Cancel</Button>
        </div>
      </div>}
    </div>
  );
}

// the lines around one place, or the way to get them.
export function SourceText({ rizin, projectId, files, at, radius }: ProjectProps & { at: SourceLine; radius: number }) {
  const file = sourceFile(files, at.file);
  const hash = file?.stored ? file.sha256 : undefined;
  const [text, setText] = useState<{ hash: string; lines: string[] }>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!hash) return;
    let active = true;
    rizin.projectFile(hash).then(data => new Blob(data ? [data as BlobPart] : []).text()).then(text => {
      if (active) setText({ hash, lines: text.split(/\r?\n/) });
    }, problem => { if (active) setError(String(problem)); });
    return () => { active = false; };
  }, [rizin, hash]);
  if (!hash) return (
    <div className="space-y-2">
      <p>{file ? `The text of ${file.path} is not stored here. It has the SHA-256 ${file.sha256}.` : 'The text of this file is not in the project.'}</p>
      <SourceChoice rizin={rizin} projectId={projectId} files={files} at={at.file} />
    </div>
  );
  if (error) return <p role="alert" className="text-destructive">{error}</p>;
  if (text?.hash !== hash) return <p role="status">Reading the text…</p>;
  const rows = sourceWindow(text.lines, at.line, radius);
  return rows.length ? <pre className="overflow-auto">{rows.map(row =>
    <div key={row.number} aria-current={row.number === at.line || undefined} className={row.number === at.line ? 'bg-accent font-bold' : ''}
      ref={row.number === at.line ? node => node?.scrollIntoView({ block: 'nearest' }) : undefined}>{row.number}  {row.content}</div>)}</pre>
    : <p>The attached file has {text.lines.length} lines. The debug information names line {at.line}, so the text is from another version.</p>;
}

export function SourceDialog({ rizin, projectId, revision, at, close }: Omit<ProjectProps, 'files'> & { revision: number; at: SourceLine; close: () => void }) {
  const { value: files, error } = useEngineData(rizin, 'files', revision, engine => engine.projectFiles());
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-auto">
        <DialogHeader>
          <DialogTitle className="mr-6 break-all">{at.file.replace(/^.*[\\/]/, '')}:{at.line}</DialogTitle>
          <DialogDescription className="break-all">{at.file}</DialogDescription>
        </DialogHeader>
        <div className="text-xs">
          {files ? <SourceText rizin={rizin} projectId={projectId} files={files} at={at} radius={40} /> : <p role="status">{error ?? 'Reading the text…'}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

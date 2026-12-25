import { useEffect, useState } from 'react';
import { Button, Dialog, DialogPanel, Select } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { sourceWindow } from '@/lib/rizin/records';
import { reasonOf } from '@/lib/rizin/projectInfo';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { attachSources, findSources, sourceFile, type SourcePick } from '@/lib/rizin/sources';
import { cn } from '@/lib/utils';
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
  const [failed, setFailed] = useState(false);
  const [question, setQuestion] = useState<Question>();
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(new Map());

  async function work(task: () => Promise<string>) {
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      setMessage(await task());
    } catch (error) {
      setMessage(reasonOf(error));
      setFailed(true);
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

  return <>
    {at && <ChooseFiles label={'Source text of ' + at} disabled={busy}
      onFiles={([file]) => void work(() => attach([{ wanted: at, from: file.webkitRelativePath || file.name }], [file]))}>Choose file</ChooseFiles>}
    <ChooseFiles label="Source folder" folder disabled={busy} onFiles={chosen => void search(chosen)}>Attach source folder</ChooseFiles>
    {message && <p role={failed ? 'alert' : 'status'} className={cn('basis-full [overflow-wrap:anywhere]', failed && 'text-danger')}>{message}</p>}
    {question && <div role="group" aria-label="Check source files" className="grid basis-full gap-2 border-t border-rule pt-1.5">
      <p>Several files fit, or only the name is the same. Check what belongs together.</p>
      <ul className="grid max-h-48 gap-1.5 overflow-auto max-sm:max-h-[30dvh]">
        {question.matches.filter(match => !settled(match)).map(({ wanted, found }) => (
          <li key={wanted} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span translate="no" className="font-mono text-xs [overflow-wrap:anywhere]"><VisibleText text={wanted} /></span>
            <Select aria-label={'File for ' + wanted} className="sm max-w-full font-mono text-xs" value={picked.get(wanted)}
              onChange={event => setPicked(new Map(picked).set(wanted, event.target.value))}>
              <option value="">Leave out</option>
              {found.map(path => <option key={path} value={path}>{path}</option>)}
            </Select>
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
  </>;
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
    rizin.projectFile(hash).then(data => {
      if (!data) throw new Error('The text of this file is no longer stored here. Open the project again and attach the file.');
      return new Blob([data as BlobPart]).text();
    }).then(text => {
      if (active) setText({ hash, lines: text.split(/\r?\n/) });
    }, problem => { if (active) setError(reasonOf(problem)); });
    return () => { active = false; };
  }, [rizin, hash]);
  if (!hash) return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <p className="basis-full [overflow-wrap:anywhere]">{file ? `The text of ${file.path} is not stored here. It has the SHA-256 ${file.sha256}.` : 'The text of this file is not in the project.'}</p>
      <SourceChoice rizin={rizin} projectId={projectId} files={files} at={at.file} />
    </div>
  );
  if (error) return <p role="alert" className="text-danger [overflow-wrap:anywhere]">{error}</p>;
  if (text?.hash !== hash) return <p role="status">Reading the text…</p>;
  const rows = sourceWindow(text.lines, at.line, radius);
  return rows.length ? <pre translate="no" dir="ltr" className="overflow-x-auto font-mono text-xs leading-5">{rows.map(({ number, content }) => {
    const wanted = number === at.line;
    return (
      <div key={number} aria-current={wanted || undefined} className={cn('min-w-fit', wanted && 'bg-line font-semibold')} ref={wanted ? node => node?.scrollIntoView({ block: 'nearest' }) : undefined}>
        <span className="mr-3 inline-block w-[6ch] select-none text-right text-ink-3">{number}</span><VisibleText text={content} /></div>
    );
  })}</pre>
    : <p>The attached file has {text.lines.length.toLocaleString()} lines. The debug information names line {at.line}, so the text is from another version.</p>;
}

export function SourceDialog({ rizin, projectId, revision, at, close }: Omit<ProjectProps, 'files'> & { revision: number; at: SourceLine; close: () => void }) {
  const { value: files, error } = useEngineData(rizin, 'files', revision, engine => engine.projectFiles());
  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel width="lg" title={<span translate="no"><VisibleText text={at.file.replace(/^.*[\\/]/, '') + ':' + at.line} /></span>} text={<span translate="no" className="font-mono text-xs"><VisibleText text={at.file} /></span>}>
        {files ? <SourceText rizin={rizin} projectId={projectId} files={files} at={at} radius={40} />
          : error ? <p role="alert" className="text-danger [overflow-wrap:anywhere]">Could not read the files of this project. {error}</p> : <p role="status">Reading the text…</p>}
      </DialogPanel>
    </Dialog>
  );
}

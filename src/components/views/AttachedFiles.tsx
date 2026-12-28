import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { MenuButton } from '@/components/ui/Menu';
import { VisibleText } from '@/components/ui/VisibleText';
import { useEngineData, useKept, useMedia } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { SMALL } from '@/lib/screens';
import { downloadBytes } from '@/lib/utils/download';
import { formatSize } from '@/lib/utils/format';
import type { CompanionRecords } from '../../../mcp/src/elfCompanion';
import { debugFile } from '../../../mcp/src/projectFiles';
import { ChooseFiles } from './ChooseFiles';
import { RegisterFile } from './RegisterFile';
import { RuleFile } from './RuleFile';
import { RuleText } from './RuleText';
import { SignatureFile } from './SignatureFile';
import { SourceChoice } from './SourceText';
import { bytesOf, stayNote, type Attaching } from './useAttaching';

const step = 50;
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

interface Props {
  rizin: RizinInstance;
  projectId: string;
  files: ListedFile[];
  attaching: Attaching;
  companion: CompanionRecords | null;
  companionError: string;
  withRecords: boolean;
  onWithRecords: (on: boolean) => void;
  onDebug: () => void;
  onFindDebug: () => void;
  onForget: () => void;
  onSeek: (address: Address) => void;
  onOpen: (file: File) => void;
  onAnalyzeAgain: () => void;
}

export function AttachedFiles({ rizin, projectId, files, attaching, companion, companionError, withRecords, onWithRecords, onDebug, onFindDebug, onForget, onSeek, onOpen, onAnalyzeAgain }: Props) {
  const { busy, error, notes, work, change, read } = attaching;
  const [open, setOpen] = useKept('Explorer/files', !useMedia(SMALL));
  const [limit, setLimit] = useState(step);
  const [rules, setRules] = useState<{ path: string; text: string } | 'new'>();
  const debug = debugFile(files);
  const raw = !!rizin.currentFile?.target;
  const { value: note } = useEngineData(rizin, 'debug note', 0, engine => engine.debugNote(), !raw && !debug);
  const missing = files.filter(({ stored }) => !stored).length;
  const withBytes = (file: ListedFile, use: (data: Uint8Array | Blob) => unknown) => work('Reading ' + file.path + '…', async () => {
    const data = await rizin.projectFile(file.sha256);
    if (!data) throw new Error('The bytes of this file are not stored here.');
    await use(data);
  });

  const identity = companion && <span title={companion.identity.buildId ?? undefined}>Verified {companion.identity.source}</span>;
  const records = companion && <label className="flex items-center gap-1.5">
    <input type="checkbox" aria-label="Show companion records" checked={withRecords} onChange={event => onWithRecords(event.target.checked)} />Show companion records
  </label>;
  const Mark = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label="Files of this project" className="shrink-0 space-y-1.5 border-b border-rule px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-1 mr-auto flex min-h-[var(--control)] min-w-0 items-center gap-1 text-left text-ink-2 hover:text-ink">
          <Mark size={14} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0">
            {files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} beside the program` : 'No files beside the program'}
          </span>
        </button>
        {open && <>
          <ChooseFiles label="Add files" multiple disabled={!!busy} onFiles={chosen => void read(chosen)}>Add files</ChooseFiles>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setRules('new')} title="Yara rules that search this program">Write rules</Button>
          {!raw && <SourceChoice rizin={rizin} projectId={projectId} files={files}>
            {(ask, reading) => <MenuButton label="Debug info" entries={() => [
              { label: 'Attach debug file', run: onDebug },
              { label: 'Find debug file', run: onFindDebug },
              { label: 'Attach source folder', run: ask },
            ]}>
              {props => <Button size="sm" variant="ghost" disabled={!!busy || reading} {...props}
                title="A debug file is an ELF file, a PDB, or the file in Contents/Resources/DWARF of a .dSYM folder">Debug info</Button>}
            </MenuButton>}
          </SourceChoice>}
        </>}
      </div>
      {!!missing && <p className="text-ink-2">{missing} without {missing === 1 ? 'its' : 'their'} bytes</p>}
      {rules && <RuleText rizin={rizin} taken={files.map(({ path }) => path)} file={rules === 'new' ? undefined : rules} onClose={() => setRules(undefined)} />}
      {busy && <p role="status">{busy}</p>}
      {(error || companionError) && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{error || companionError}</p>}
      {notes.map(note => <p key={note} role="status" className="text-ink-2 [overflow-wrap:anywhere]"><VisibleText text={note} /></p>)}
      {open && <>
        {companion && !debug && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span translate="no" className="font-mono text-xs [overflow-wrap:anywhere]"><VisibleText text={companion.fileName} /></span>{identity}{records}
          <span className="text-ink-2">Only its records are kept. Attach the file again to analyze with it.</span>
          <Button size="sm" variant="outline" onClick={onForget}>Remove records</Button>
        </div>}
        {!!files.length && <ul className="max-h-48 divide-y divide-rule overflow-auto border-t border-rule max-sm:max-h-[30dvh]">
          {files.slice(0, limit).map(file => (
            <li key={file.path} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
              <span translate="no" className="font-mono text-xs [overflow-wrap:anywhere]"><VisibleText text={file.path} /></span>
              <span className="text-ink-2 [overflow-wrap:anywhere]" title={'SHA-256 ' + file.sha256}>
                {file.role}, {formatSize(file.size)}, {file.stored ? <span className="font-mono text-xs">{file.sha256.slice(0, 12)}</span>
                  : <>its bytes are not stored here, SHA-256 <span className="font-mono text-xs">{file.sha256}</span></>}
              </span>
              {file === debug && <>{identity}{records}</>}
              {file.device !== undefined ? <RegisterFile rizin={rizin} file={file} attaching={attaching} onSeek={onSeek} />
                : file.rules !== undefined ? <RuleFile rizin={rizin} file={file} attaching={attaching} onSeek={onSeek}
                  onEdit={() => void withBytes(file, async data => setRules({ path: file.path, text: await new Blob([data as BlobPart]).text() }))} />
                : file.role === 'data' && <SignatureFile rizin={rizin} file={file} attaching={attaching} onSeek={onSeek} />}
              <span className="ml-auto flex flex-wrap gap-1.5">
                {file.stored ? <>
                  {file !== debug && <Button size="sm" variant="ghost" disabled={!!busy} aria-label={'Open ' + file.path}
                    onClick={() => void withBytes(file, data => onOpen(new File([data as BlobPart], nameOf(file.path))))}>Open</Button>}
                  <Button size="sm" variant="ghost" disabled={!!busy} aria-label={'Download ' + file.path}
                    onClick={() => void withBytes(file, data => downloadBytes(data, nameOf(file.path)))}>Download</Button>
                </> : <ChooseFiles label={'Choose ' + file.path} disabled={!!busy}
                  onFiles={([chosen]) => void change('Checking ' + chosen.name + '…', async () => ({ found: await bytesOf(chosen, file.role) }))}>
                  Choose file
                </ChooseFiles>}
                <Button size="sm" variant="ghost" disabled={!!busy} aria-label={'Remove ' + file.path}
                  onClick={() => void change('Removing ' + file.path + '…', async () => ({ remove: file.path }), stayNote(rizin, file))}>Remove</Button>
              </span>
            </li>
          ))}
          {files.length > limit && <li className="py-1"><Button size="sm" variant="outline" onClick={() => setLimit(limit + step)}>Show {Math.min(step, files.length - limit)} more</Button></li>}
        </ul>}
        {!debug && note && <p className="text-ink-2 [overflow-wrap:anywhere]"><VisibleText text={note} /></p>}
        {debug?.stored && !debug.late && !Object.keys(rizin.analyzed.runs).length &&
          <p className="text-ink-2">The first analysis takes the names and types of the debug file.</p>}
        {debug?.stored && debug.late && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p className="text-ink-2">The debug file came after other work in this project. Its names, types and variables need a new analysis.</p>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={onAnalyzeAgain}>Analyze again with this debug file</Button>
        </div>}
      </>}
    </section>
  );
}

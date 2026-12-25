import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { toast } from '@/lib/toast';
import { Button, Field, Progress, Select } from '@/components/ui';
import { FreeSpace } from '@/components/file/FreeSpace';
import { PrivateChoice } from '@/components/file/PrivateChoice';
import { FactTable, TargetChoice } from '@/components/file/TargetChoice';
import { useAnswer } from '@/hooks';
import { codeSize, memoryNote } from '@/lib/deviceMemory';
import { computeFileHash, createContext, listContexts, listContextsForHash, type RzwebContext } from '@/lib/rizin';
import { storageRefused, type StoredFile } from '@/lib/rizin/contextStore';
import { fileHeader } from '@/lib/rizin/fileHeader';
import { importFile, storedAlike } from '@/lib/rizin/fileImport';
import { fileMembers, type FileMember } from '@/lib/rizin/fileMembers';
import { placeText, reasonOf } from '@/lib/rizin/projectInfo';
import { automatic, otherProcessor, readDraft, wayOf, type OpeningDraft } from '@/lib/rizin/rawMapping';
import { type Beginning, startOf } from '@/lib/rizin/startAgain';
import { freeSpace } from '@/lib/rizin/storageSpace';
import { TargetPreview } from '@/lib/rizin/targetPreview';
import { isStorageFull } from '@/lib/rizin/transaction';
import { formatSize } from '@/lib/utils/format';
import { useSettingsStore, useTabStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import { checkFileSize, wholeFileBytes } from '../../../mcp/src/fileBytes';
import { projectName } from '../../../mcp/src/names';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';

// brings the saved projects into view when they are offered, and the enter key takes the first.
const seen = (button: HTMLButtonElement | null) => button?.focus();

// the button that had the focus is gone when a file is chosen.
const takesOver = (button: HTMLButtonElement | null) => { if (document.activeElement === document.body) button?.focus(); };

const depthText = (depth: number) => depth ? `${depths[stages[depth - 1]].name} (${stages[depth - 1]})` : 'No analysis';

interface Props {
  file: File;
  temporary: boolean;
  onTemporary: (temporary: boolean) => void;
  // the project whose file is opened in another way.
  source?: RzwebContext;
  // what comes along from it.
  beginning?: Beginning;
  onOpen: (file: LoadedFile) => void;
  openButton?: RefObject<HTMLButtonElement | null>;
  // more buttons beside the main one of a dialog.
  children?: ReactNode;
  // the options and the buttons in a dialog.
  frame?: (options: ReactNode, actions: ReactNode) => ReactNode;
  // on the start page the buttons come first, one for each way to open the file.
  direct?: boolean;
}

export function OpenOptions({ file: container, temporary, onTemporary, source, beginning, onOpen, openButton, children, frame, direct }: Props) {
  const usualDepth = useSettingsStore(({ noAnalysis, analysisDepth }) => noAnalysis ? 0 : analysisDepth);
  const tabs = useTabStore(state => state.tabs);
  const [chosenDepth, setDepth] = useState<number>();
  const depth = chosenDepth ?? source?.analysisDepth ?? usualDepth;
  const [draft, setDraft] = useState(() => wayOf(source));
  const [members, setMembers] = useState<FileMember[]>();
  const [membersProblem, setMembersProblem] = useState('');
  const [memberIndex, setMemberIndex] = useState(-1);
  const [header, setHeader] = useState<string[]>();
  const [mapped, setMapped] = useState<RzwebContext[]>([]);
  const [looking, setLooking] = useState<{ file: File; engine: TargetPreview } | null>(null);
  const [matches, setMatches] = useState<RzwebContext[]>();
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<{ done: number; stop: AbortController } | null>(null);
  // how much room is missing.
  const [full, setFull] = useState(0);
  const [freeing, setFreeing] = useState(false);
  // why the file could not become a project.
  const [unsaved, setUnsaved] = useState('');
  // it was asked for without an analysis, whatever the depth says.
  const [skipping, setSkipping] = useState(false);
  const ways = useRef<HTMLDivElement>(null);
  const raw = draft.loader !== automatic;

  // another file keeps the chosen target, but not what belongs to its own bytes.
  const [previous, setPrevious] = useState(container);
  if (previous !== container) {
    setPrevious(container);
    setMembers(undefined);
    setMembersProblem('');
    setMemberIndex(-1);
    setDepth(undefined);
  }
  const member = members?.[memberIndex];
  const file = useMemo(() => member
    ? new File([container.slice(member.offset, member.offset + member.length)], `${container.name} · ${member.name} @ 0x${member.offset.toString(16)}`)
    : container, [container, member]);
  const { size } = file;
  const large = size > wholeFileBytes;
  // the answers for the file before are not for this one.
  const preview = looking && looking.file === file ? looking.engine : null;

  const reconsider = useCallback(() => {
    setMatches(undefined);
    setFull(0);
    setUnsaved('');
  }, []);
  const change = useCallback((next: Partial<OpeningDraft>) => {
    setDraft(current => ({ ...current, ...next }));
    reconsider();
  }, [reconsider]);

  useEffect(() => {
    let active = true;
    listContexts().then(all => { if (active) setMapped(all.filter(({ id, target }) => target && id !== source?.id)); }, () => undefined);
    return () => { active = false; };
  }, [source?.id]);

  useEffect(() => {
    const controller = new AbortController();
    const report = (show: () => void) => { if (!controller.signal.aborted) show(); };
    fileMembers(container, controller.signal).then(rows => report(() => setMembers(rows)), error => report(() => {
      setMembers([]);
      setMembersProblem(reasonOf(error));
    }));
    return () => controller.abort();
  }, [container]);

  useEffect(() => {
    if (!source) change({ regions: [], loadBase: '' });
    setHeader(undefined);
    let active = true;
    file.slice(0, 65536).arrayBuffer().then(data => fileHeader(data) ?? ['No recognized header in the first 64 KiB'], () => ['Preview unavailable'])
      .then(text => { if (active) setHeader(text); });
    const engine = file.size ? new TargetPreview(file) : null;
    setLooking(engine && { file, engine });
    return () => {
      active = false;
      engine?.close();
    };
  }, [file, source, change]);

  const detected = useAnswer(preview, 'file', engine => engine.describe());
  const ownBase = detected?.value?.base;
  const { choice, problem } = useMemo(() => {
    try {
      return { choice: readDraft(draft, size, ownBase) };
    } catch (error) {
      return { problem: (error as Error).message };
    }
  }, [draft, size, ownBase]);
  const differs = !!(choice?.target || choice?.loadBase);
  const opened = useAnswer(preview, detected && differs ? JSON.stringify(choice) : null,
    engine => engine.describe(choice?.target, choice?.loadBase), 250);
  const refusal = problem ?? (detected?.value && opened?.problem);

  const importing = useRef<AbortController>(undefined);
  const cancelled = () => !!importing.current?.signal.aborted;
  useEffect(() => () => importing.current?.abort(), []);

  // a large file goes into the store while it is hashed.
  async function read<T>(add: (data: Uint8Array | StoredFile) => Promise<T>) {
    if (!large) return add(new Uint8Array(await file.arrayBuffer()));
    const stop = importing.current = new AbortController();
    setReading({ done: 0, stop });
    try {
      return await importFile(file, { signal: stop.signal, onProgress: done => setReading({ done, stop }) }, add);
    } finally {
      setReading(null);
    }
  }

  const [known] = matches ?? (source ? [source] : []);
  // a file that is saved already needs room only for its new project.
  const needed = known ? 2 ** 20 : size;

  async function open({ again = !!source, inMemory = temporary, skip = skipping } = {}) {
    if (!choice) return false;
    const analysisDepth = skip ? 0 : depth;
    let saving = false;
    importing.current = undefined;
    setSkipping(skip);
    setBusy(true);
    setUnsaved('');
    try {
      checkFileSize(size);
      const start = beginning && startOf(beginning, { base: choice.loadBase, target: choice.target });
      // whether the file opens that way can still be open.
      if (differs && !opened?.value) await preview?.describe(choice.target, choice.loadBase);
      if (inMemory || await storageRefused()) {
        const data = large ? file : new Uint8Array(await file.arrayBuffer());
        onOpen({
          id: crypto.randomUUID(), name: projectName(file.name), data, tab: {}, size, loadedAt: Date.now(), temporary: true,
          artifactHash: data instanceof Uint8Array ? await computeFileHash(data) : undefined, analysisDepth, start, ...choice,
        });
        return true;
      }
      const add = async (data: Uint8Array | StoredFile) => {
        const found = again ? [] : await listContextsForHash(data instanceof Uint8Array ? await computeFileHash(data) : data.hash);
        if (found.length) {
          const wanted = placeText(choice);
          setMatches(found.sort((a, b) => Number(placeText(b) === wanted) - Number(placeText(a) === wanted) || b.updatedAt - a.updatedAt));
          return false;
        }
        const origin = source ? { kind: 'fork' as const, name: source.name }
          : member ? { kind: 'member' as const, name: container.name } : undefined;
        const context = await createContext({
          name: file.name, data, analysisDepth, origin, ...choice,
          notes: source?.notes, tags: source?.tags, searches: source?.searches, text: source?.text, editedFrom: source?.editedFrom, ...start,
        });
        onOpen(savedFile(context));
        return true;
      };
      saving = true;
      if (known) return await add({ hash: known.artifactHash, size });
      // a small one is just tried, the browser's numbers are too rough for it.
      const missing = large && !await storedAlike(file) ? size - await freeSpace() : 0;
      if (missing > 0) {
        setFull(missing);
        return false;
      }
      return await read(add);
    } catch (error) {
      if (isStorageFull(error)) {
        const missing = needed - await freeSpace();
        setFull(missing > 0 ? missing : needed);
      } else if (cancelled()) return false;
      else if (saving) setUnsaved(reasonOf(error));
      else toast.error(reasonOf(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const toggleRaw = () => {
    const { arch = '', bits = 0, bigEndian = false } = detected?.value ?? {};
    change(raw ? { loader: automatic } : { loader: otherProcessor, arch, cpu: '', bits, bigEndian });
    if (!raw) setTimeout(() => ways.current?.querySelector<HTMLElement>('[aria-label=Processor]')?.focus());
  };

  const { damage } = detected?.value ?? {};
  const facts = (differs ? opened?.value : undefined) ?? detected?.value;
  const note = facts && memoryNote({ size, code: codeSize(size, facts), depth },
    direct ? [] : tabs.map(({ file: { size } }) => ({ size, code: codeSize(size), depth: usualDepth })));
  const parts = <>
    {membersProblem && <p role="status">{membersProblem} Only the whole file is available.</p>}
    {!!members?.length && (
      <Field label="Object or slice" hint={member && 'The project and its exports contain only this selection.'}>
        {about => <Select {...about} aria-label="Object or slice" value={memberIndex} disabled={busy} onChange={event => setMemberIndex(Number(event.target.value))}>
          <option value={-1}>Whole file</option>
          {members.map((part, index) => <option value={index} key={part.offset}>{part.name} at 0x{part.offset.toString(16)}, {formatSize(part.length)}</option>)}
        </Select>}
      </Field>
    )}
    <div ref={ways} className="grid gap-1">
      <TargetChoice draft={draft} onChange={change} preview={preview} ownBase={detected ? ownBase ?? null : undefined} mapped={mapped} length={size} disabled={busy}>
        <Field label="Analysis depth">
          {about => <Select {...about} value={depth} disabled={busy} onChange={event => setDepth(Number(event.target.value))}>
            <option value={0}>Skip automatic analysis</option>
            {stages.map((id, i) => <option key={id} value={i + 1}>{depthText(i + 1)}</option>)}
          </Select>}
        </Field>
      </TargetChoice>
      {refusal && <p role="alert" className="text-danger">{refusal}</p>}
    </div>
    <div>
      {(!direct || member) && <p className="flex"><span className="w-[124px] shrink-0 text-ink-2">Header preview</span><span className="min-w-0">{header?.join(', ') ?? 'Reading…'}</span></p>}
      {!!size && (detected?.problem ? <p role="status">Rizin could not look at this file. {detected.problem}</p>
        : <FactTable detected={detected?.value} opened={differs ? opened?.value : undefined} />)}
      {!!size && !detected && <p role="status" className="sr-only">Rizin is looking at the file…</p>}
      {damage && <p role="status" className="pt-1">{damage}</p>}
    </div>
  </>;
  const privacy = (
    <PrivateChoice checked={temporary} disabled={busy} large={large} onChange={next => {
      onTemporary(next);
      reconsider();
    }} />
  );
  const unsavedText = large ? 'open it without saving. It is then read from the disk, and your changes stay in memory until you export them.'
    : 'open it in memory and export what you want to keep.';
  const openUnsaved = (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void open({ inMemory: true })}>{large ? 'Open without saving' : 'Open in memory'}</Button>
  );
  const answers = <>
    {note && <p role="status" className="border-y border-rule py-3">{note}</p>}
    {matches && (
      <div role="group" aria-label="Saved projects of this file" className="grid gap-2 border-y border-rule py-3">
        <div>
          <p className="font-semibold">This file already has {matches.length === 1 ? 'a project' : `${matches.length} projects`}.</p>
          <p className="text-ink-2">Resume keeps names, comments and analysis. New context starts a separate history.</p>
        </div>
        <ul className="-m-1 grid max-h-48 gap-1.5 overflow-auto p-1">
          {matches.map((context, index) => (
            <li key={context.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Button ref={index ? undefined : seen} size="sm" className="max-w-full" disabled={busy} onClick={() => onOpen(savedFile(context))}>
                <span className="truncate">Resume {context.name}</span>
              </Button>
              <span className="text-xs text-ink-2">
                {[placeText(context) ?? 'As detected', depthText(context.analysisDepth), new Date(context.updatedAt).toLocaleString()].join(', ')}
              </span>
            </li>
          ))}
        </ul>
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => void open({ again: true })} loading={busy}>New context</Button>
      </div>
    )}
    {reading && (
      <div className="grid gap-2">
        <p role="status">Saving the file in this browser…</p>
        <Progress label={'Saving ' + file.name} value={reading.done} max={size} />
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs text-ink-2">{formatSize(reading.done)} of {formatSize(size)}</span>
          <Button size="sm" variant="outline" onClick={() => reading.stop.abort()}>Cancel</Button>
        </div>
      </div>
    )}
    {!!full && (
      <div role="alert" className="grid gap-2 border-y border-rule py-3">
        <div>
          <p className="font-semibold [overflow-wrap:anywhere]">There is no room for {known && 'another project of '}{projectName(file.name)} in this browser.</p>
          <p className="text-ink-2">
            {!known && `It has ${formatSize(size)}${full < size ? `, and this site can store ${formatSize(size - full)} more` : ''}. `}
            Free space to save it as a project, or {unsavedText}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => setFreeing(true)}>Free space</Button>
          {openUnsaved}
        </div>
      </div>
    )}
    {unsaved && (
      <div role="alert" className="grid gap-2 border-y border-rule py-3">
        <div>
          <p className="font-semibold [overflow-wrap:anywhere]">{projectName(file.name)} could not be saved in this browser.</p>
          <p className="text-ink-2">{unsaved} Try again, or {unsavedText}</p>
        </div>
        <div>{openUnsaved}</div>
      </div>
    )}
    {freeing && <FreeSpace needed={full || needed} retry={() => open({ again: true })} onClose={() => setFreeing(false)} />}
  </>;
  const blocked = busy || !!refusal;
  // a question below has the main button for a while.
  const main = (
    <Button ref={direct ? takesOver : openButton} variant={matches || full ? 'outline' : 'default'} onClick={() => void open({ skip: false })} disabled={blocked} loading={busy && !matches}>{depth ? 'Analyze' : 'Open'}</Button>
  );
  if (direct) return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap gap-2">
        {main}
        {depth > 0 && <Button variant="outline" disabled={blocked} onClick={() => void open({ skip: true })}>Open without analysis</Button>}
        <Button variant="outline" className="aria-pressed:border-ink aria-pressed:bg-line aria-pressed:text-ink" aria-pressed={raw} disabled={busy} onClick={toggleRaw}>As raw bytes</Button>
      </div>
      {answers}
      {privacy}
      {parts}
    </div>
  );
  return frame!(<div className="grid grid-cols-1 gap-4">{parts}{privacy}{answers}</div>,
    <><span className="mr-auto text-xs text-ink-2">Opens read-only</span>{children}{main}</>);
}

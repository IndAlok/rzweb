import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { toast } from '@/lib/toast';
import { Button, Check, Field, Input, Progress, Select } from '@/components/ui';
import { FreeSpace } from '@/components/file/FreeSpace';
import { MemberList } from '@/components/file/MemberList';
import { PrivateChoice } from '@/components/file/PrivateChoice';
import { FactTable, TargetChoice } from '@/components/file/TargetChoice';
import { TargetProposals } from '@/components/file/TargetProposals';
import { useAnswer, useMembers, useTabLimit } from '@/hooks';
import { codeSize, memoryNote } from '@/lib/deviceMemory';
import { createContext, listContexts, listContextsForHash, type RzwebContext } from '@/lib/rizin';
import type { Member, Row } from '@/lib/rizin/containers';
import { storageRefused, type StoredFile } from '@/lib/rizin/contextStore';
import { fileHeader } from '@/lib/rizin/fileHeader';
import { hashBytes, importFile, storedAlike } from '@/lib/rizin/fileImport';
import { placeText, reasonOf } from '@/lib/rizin/projectInfo';
import { automatic, draftOf, emptyDraft, otherProcessor, readDraft, wayOf, type OpeningDraft } from '@/lib/rizin/rawMapping';
import { type Beginning, startOf } from '@/lib/rizin/startAgain';
import { readLine, takeOptions } from '@/lib/rizin/startLine';
import { freeSpace } from '@/lib/rizin/storageSpace';
import { TargetPreview } from '@/lib/rizin/targetPreview';
import { isStorageFull } from '@/lib/rizin/transaction';
import { cn } from '@/lib/utils';
import { formatSize } from '@/lib/utils/format';
import { headWords, noHeader } from '@/lib/firstBytes';
import { useSettingsStore, useTabStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import { checkFileSize, wholeFileBytes } from '../../../mcp/src/fileBytes';
import { fileFormats } from '../../../mcp/src/formatList';
import { projectName } from '../../../mcp/src/names';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';
import { lineOfForm } from '../../../mcp/src/startOptions';
import { codeOf } from '../../../mcp/src/toolError';

// brings the saved projects into view when they are offered, and the enter key takes the first.
const seen = (button: HTMLButtonElement | null) => button?.focus();

const depthText = (depth: number) => depth ? `${depths[stages[depth - 1]].name} (${stages[depth - 1]})` : 'No analysis';

// a file and the way to open it.
interface Wanted {
  file: File;
  choice: ReturnType<typeof readDraft> & ReturnType<typeof takeOptions>;
  member?: Member;
  // a project that has the bytes already.
  known?: RzwebContext;
}

interface How {
  // makes another project of a file that has one.
  again?: boolean;
  // takes the project that the file has.
  resume?: boolean;
  inMemory?: boolean;
  skip?: boolean;
}

interface Props {
  file: File;
  temporary: boolean;
  onTemporary: (temporary: boolean) => void;
  // the project whose file is opened in another way.
  source?: RzwebContext;
  // what comes along from it.
  beginning?: Beginning;
  onOpen: (file: LoadedFile) => void;
  // the file was taken away while it was saved. its project is in the library.
  onLeft?: () => void;
  // what the file is when only its content says so.
  onFound?: (what: string) => void;
  openButton?: RefObject<HTMLButtonElement | null>;
  // more buttons beside the main one of a dialog.
  children?: ReactNode;
  // the options and the buttons in a dialog.
  frame?: (options: ReactNode, actions: ReactNode, listed: boolean) => ReactNode;
  // on the start page the buttons come first, one for each way to open the file.
  direct?: boolean;
}

export function OpenOptions({ file: picked, temporary, onTemporary, source, beginning, onOpen, onLeft, onFound, openButton, children, frame, direct }: Props) {
  const usualDepth = useSettingsStore(({ noAnalysis, analysisDepth }) => noAnalysis ? 0 : analysisDepth);
  const { openWritable: writable, setOpenWritable, startScript } = useSettingsStore();
  const tabs = useTabStore(state => state.tabs);
  const [chosenDepth, setDepth] = useState<number>();
  const depth = chosenDepth ?? source?.analysisDepth ?? usualDepth;
  const [draft, setDraft] = useState(() => wayOf(source));
  // options of rizin that no other field has, and the line while it is typed.
  const [rest, setRest] = useState(source?.options?.line ?? '');
  const [line, setLine] = useState<string>();
  // a container or a proposal filled in the form. it knows only its own file.
  const [filled, setFilled] = useState(false);
  const members = useMembers(picked, !!source);
  const { view, browser, list, member, taking } = members;
  const limit = useTabLimit();
  const [header, setHeader] = useState<string[]>();
  const [mapped, setMapped] = useState<RzwebContext[]>([]);
  const [looking, setLooking] = useState<{ file: File; engine: TargetPreview } | null>(null);
  // what stands in the way of a file: projects that it has already, how much room is missing, or why it could not become a project.
  const [question, setQuestion] = useState<{ file: File; matches?: RzwebContext[]; full?: number; unsaved?: string }>();
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<{ file: File; done: number; stop: AbortController } | null>(null);
  const [freeing, setFreeing] = useState(false);
  // it was asked for without an analysis, whatever the depth says.
  const [skipping, setSkipping] = useState(false);
  // a click before it was known what the file is. it counts as soon as it is.
  const [early, setEarly] = useState<How>();
  const ways = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const ownButton = useRef<HTMLButtonElement>(null);
  const button = openButton ?? ownButton;
  // a dialog gives the focus to its first button itself.
  const shown = useRef(direct ? undefined : view);
  const raw = draft.loader !== automatic;

  const [previous, setPrevious] = useState(picked);
  if (previous !== picked) {
    setPrevious(picked);
    setDepth(undefined);
    setEarly(undefined);
  }
  // nothing while the files inside are listed.
  const file = view === 'file' ? member?.file ?? picked : null;
  const size = file?.size ?? 0;
  const large = size > wholeFileBytes;
  const [shownFile, setShownFile] = useState<File | null>(null);
  if (shownFile !== file) {
    setShownFile(file);
    // another file keeps the chosen target, but not what belongs to its own bytes.
    if (!source) setDraft(current => ({ ...current, ...filled ? emptyDraft : { regions: [], entry: '', loadBase: '' } }));
    setFilled(false);
    setLine(undefined);
    setHeader(undefined);
  }
  const { matches, full = 0, unsaved } = question && question.file === file ? question : {};
  const [known] = matches ?? (source && !member ? [source] : []);
  // the answers for the file before are not for this one.
  const preview = looking && looking.file === file ? looking.engine : null;

  const change = useCallback((next: Partial<OpeningDraft>) => {
    setDraft(current => ({ ...current, ...next }));
    setLine(undefined);
    setQuestion(undefined);
  }, []);
  const fillIn = useCallback((next: OpeningDraft) => {
    setFilled(true);
    change(next);
  }, [change]);

  useEffect(() => {
    let active = true;
    listContexts().then(all => { if (active) setMapped(all.filter(({ id, target }) => target && id !== source?.id)); }, () => undefined);
    return () => { active = false; };
  }, [source?.id]);

  useEffect(() => {
    if (!file) return;
    let active = true;
    file.slice(0, 65536).arrayBuffer().then(data => fileHeader(data) ?? headWords(data) ?? [], () => ['Preview unavailable'])
      .then(text => { if (active) setHeader(text); });
    const engine = file.size ? new TargetPreview(file) : null;
    setLooking(engine && { file, engine });
    return () => {
      active = false;
      engine?.close();
    };
  }, [file]);

  const detected = useAnswer(preview, 'file', engine => engine.describe());
  const ownBase = detected?.value?.base;
  const format = detected?.value?.format && (fileFormats.find(([id]) => id === detected.value!.format)?.[1] ?? detected.value.format);
  const holds = list?.level.length === 0 && !list.listing?.behind ? list.listing?.format : undefined;
  const itself = holds ?? (member ? undefined : format);
  useEffect(() => { if (itself) onFound?.(itself); }, [itself, onFound]);
  // what a container says about a file counts when the file does not say it itself. until that is known, it does not open.
  const place = detected && !detected.value?.format ? member?.place : undefined;
  const undecided = !!member?.place && !!size && (!detected || !!place && !filled);
  useEffect(() => { if (place) fillIn(draftOf(place)); }, [place, fillIn]);
  const { choice, problem } = useMemo(() => {
    try {
      return { choice: { ...readDraft(draft, size, ownBase), ...takeOptions(rest, source?.options?.before) } };
    } catch (error) {
      return { problem: (error as Error).message };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, size, ownBase, rest, source, startScript]);
  const typed = useMemo(() => {
    if (line === undefined) return {};
    try {
      return { read: readLine(line, { draft, target: choice?.target, depth }) };
    } catch (error) {
      return { problem: (error as Error).message };
    }
  }, [line, draft, choice, depth]);
  const type = (text: string) => {
    setLine(text);
    setQuestion(undefined);
    try {
      const { draft: next, depth: stages, writable: write, rest } = readLine(text, { draft, target: choice?.target, depth });
      setDraft(next);
      setDepth(stages);
      setRest(rest);
      if (write !== writable) setOpenWritable(write);
    } catch {
      // the reason stands under the field.
    }
  };
  const differs = !!(choice?.target || choice?.loadBase || choice?.options);
  const opened = useAnswer(preview, detected && differs ? JSON.stringify([choice?.target, choice?.loadBase, choice?.options]) : null,
    engine => engine.describe(choice?.target, choice?.loadBase, choice?.options), 250);
  const refusal = file && !size ? 'An empty file cannot be opened.' : typed.problem ?? problem ?? (detected?.value && opened?.problem);

  // what had the focus is gone when a file is chosen or the list goes. the keys of the main button belong to the list as soon as it is there.
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    const at = document.activeElement;
    const lost = !at || at.matches('body, [role=dialog]');
    if (view !== 'list') {
      if (lost) button.current?.focus();
    } else if (lost || at === button.current) inner.current!.querySelector<HTMLElement>('[role=listbox]')!.focus({ preventScroll: true });
  }, [view, button]);

  const importing = useRef<AbortController>(undefined);
  const cancelled = () => !!importing.current?.signal.aborted;
  const latest = useRef<File>(undefined);
  useEffect(() => {
    latest.current = picked;
    return () => {
      latest.current = undefined;
      importing.current?.abort();
    };
  }, [picked]);
  const left = () => latest.current !== picked;

  // a large file goes into the store while it is hashed.
  async function read<T>(file: File, add: (data: Uint8Array | StoredFile) => Promise<T>) {
    if (file.size <= wholeFileBytes) return add(new Uint8Array(await file.arrayBuffer()));
    const stop = importing.current = new AbortController();
    setReading({ file, done: 0, stop });
    try {
      return await importFile(file, { signal: stop.signal, onProgress: done => setReading({ file, done, stop }) }, add);
    } finally {
      setReading(null);
    }
  }

  // nothing when there is a question first.
  async function load({ file, choice: { starting, ...choice }, member, known }: Wanted, { again = !!source, resume, inMemory = temporary, skip = skipping }: How = {}): Promise<LoadedFile | undefined> {
    const { size } = file;
    const large = size > wholeFileBytes;
    const text = member ? member.place?.text : source?.text;
    const analysisDepth = skip ? 0 : depth;
    setSkipping(skip);
    checkFileSize(size);
    const start = beginning && startOf(beginning, { base: choice.loadBase, target: choice.target });
    if (inMemory || await storageRefused()) {
      const data = large ? file : new Uint8Array(await file.arrayBuffer());
      return { id: crypto.randomUUID(), name: projectName(file.name), data, tab: {}, size, loadedAt: Date.now(), temporary: true,
        artifactHash: data instanceof Uint8Array ? await hashBytes(data) : undefined, analysisDepth, text, start, starting, ...choice };
    }
    const add = async (data: Uint8Array | StoredFile) => {
      const hash = data instanceof Uint8Array ? await hashBytes(data) : data.hash;
      const found = again ? [] : await listContextsForHash(hash);
      const wanted = placeText(choice);
      const same = found.find(context => placeText(context) === wanted);
      if (resume && same) return savedFile(same, file);
      if (found.length && !resume) {
        setQuestion({ file, matches: found.sort((a, b) => Number(placeText(b) === wanted) - Number(placeText(a) === wanted) || b.updatedAt - a.updatedAt) });
        return undefined;
      }
      const origin = member?.origin ?? (source && { kind: 'fork' as const, name: source.name });
      return { starting, ...savedFile(await createContext({
        name: file.name, data, hash, analysisDepth, origin, text, ...choice,
        notes: source?.notes, tags: source?.tags, searches: source?.searches, editedFrom: source?.editedFrom, ...start,
      }), file) };
    };
    // a file that is saved already needs room only for its new project.
    const needed = known ? 2 ** 20 : size;
    // a small one is just tried, the browser's numbers are too rough for it.
    let missing = large && !known && !await storedAlike(file) ? size - await freeSpace() : 0;
    if (missing <= 0) {
      try {
        return await (known ? add({ hash: known.artifactHash, size }) : read(file, add));
      } catch (error) {
        if (cancelled()) return undefined;
        if (codeOf(error) === 'file-unavailable') throw error;
        if (!isStorageFull(error)) {
          setQuestion({ file, unsaved: reasonOf(error) });
          return undefined;
        }
        missing = needed - await freeSpace();
      }
    }
    setQuestion({ file, full: missing > 0 ? missing : needed });
    return undefined;
  }

  // opens what the work gives, if it gives something.
  async function attempt(work: () => Promise<LoadedFile | undefined>) {
    importing.current = undefined;
    setBusy(true);
    setQuestion(current => current?.unsaved ? undefined : current);
    try {
      const opened = await work();
      if (opened) (left() ? onLeft : onOpen)?.(opened);
      return !!opened;
    } catch (error) {
      toast.error(reasonOf(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const open = (how?: How) => attempt(async () => {
    if (!file || !choice) return undefined;
    // whether the file opens that way can still be open.
    if (differs && !opened?.value) {
      try {
        await preview?.describe(choice.target, choice.loadBase, choice.options);
      } catch (error) {
        // the file was taken away meanwhile, and nothing was saved yet.
        if (left()) return undefined;
        throw error;
      }
    }
    return load({ file, choice, member, known }, how);
  });
  const facts = (differs ? opened?.value : undefined) ?? detected?.value;
  const weigh = (code: number) => memoryNote({ size, code, depth },
    direct ? [] : tabs.map(({ file: { size } }) => ({ size, code: codeSize(size), depth: usualDepth })));
  const note = facts && weigh(codeSize(size, facts));
  // a file that may be too large opens when its parts are known, so that nobody misses the note.
  const unweighed = !!size && !detected && !!weigh(size);
  useEffect(() => {
    if (!early || view === 'looking' || undecided || unweighed) return;
    setEarly(undefined);
    if (note && !early.skip) return;
    // the reason why it cannot open stands under the fields by now.
    if (view === 'file' && !refusal) void open(early);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [early, view, undecided, unweighed]);

  // a program opens at once, a container shows its files, anything else its options. a file that is only packed counts as what is inside.
  const openRow = (row: Pick<Row, 'name' | 'index' | 'kind'>, { options, skip }: { options?: boolean; skip?: boolean } = {}) => attempt(async () => {
    const kind = options ? undefined : await browser!.kindOf(row);
    if (kind?.container && !(kind.packs && await browser!.wraps(row))) return void browser!.open([...browser!.view.level, row.index]).catch(() => undefined);
    const taken = await members.take(row);
    if (!taken) return undefined;
    const loaded = kind && taken.program ? await load({ file: taken.file, choice: takeOptions(''), member: taken }, { skip }) : undefined;
    if (!loaded) members.show({ view: 'file', member: taken });
    return loaded;
  });

  const openPacked = (row: Pick<Row, 'name' | 'index'>) => attempt(async () => {
    const taken = await members.take(row, true);
    if (taken) members.show({ member: taken });
    return undefined;
  });

  // the first one is shown, the others wait in tabs or in the library.
  const openRows = (chosen: Row[], skip: boolean) => attempt(async () => {
    const free = limit - useTabStore.getState().tabs.length;
    if (chosen.length > free && (temporary || await storageRefused())) throw new Error(`Up to ${limit} binaries can be open at once. Choose fewer files.`);
    const loaded: LoadedFile[] = [];
    for (const row of chosen) {
      const taken = await members.take(row);
      if (!taken || left()) break;
      const { file, place, program } = taken;
      const choice = { ...takeOptions(''), ...place?.arch && !program ? readDraft(draftOf(place), file.size) : {} };
      // firmware text names no processor, so somebody has to.
      const added = place && !place.arch && !program ? undefined : await load({ file, choice, member: taken }, { resume: true, skip });
      if (!added) {
        members.show({ view: 'file', member: taken });
        if (loaded.length) toast.success(`${loaded.length === 1 ? '1 project was' : `${loaded.length} projects were`} added to the library before that.`);
        return undefined;
      }
      loaded.push(added);
    }
    const [first, ...others] = loaded;
    if (left()) return first;
    others.slice(0, Math.max(0, free - 1)).forEach(other => useTabStore.getState().openTab(other));
    if (others.length >= free) toast.success(`${loaded.length} projects were added to the library. Up to ${limit} binaries can be open at once.`);
    return first;
  });

  const toggleRaw = () => {
    const { arch = '', bits = 0, bigEndian = false } = detected?.value ?? {};
    change(raw ? { loader: automatic } : { loader: otherProcessor, arch, cpu: '', bits, bigEndian });
    if (!raw) setTimeout(() => ways.current?.querySelector<HTMLElement>('[aria-label=Processor]')?.focus());
  };

  const { damage, look } = detected?.value ?? {};
  const back = members.container && !members.single && (
    <div className="flex min-w-0 items-center gap-3">
      <Button variant="ghost" size="sm" className="-ml-2.5 min-w-0 max-w-full shrink" disabled={busy} onClick={() => members.show({ view: 'list', member: undefined, problem: undefined })}>
        <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /><span className="truncate">{member ? <>Back to <span translate="no">{browser!.title(browser!.view.level.length)}</span></> : 'Show the files inside'}</span>
      </Button>
      {member && <span translate="no" className="min-w-0 flex-1 truncate font-mono text-xs" title={member.name}>{member.name}</span>}
    </div>
  );
  const unpacking = taking && (
    <div className="grid gap-1.5">
      <Progress label={'Unpacking ' + taking.name} value={taking.done} max={taking.total ?? 0} />
      <div className="flex min-h-control items-center justify-between gap-3">
        <p className="flex min-w-0 text-xs text-ink-2">
          <span role="status" className="truncate">Unpacking <span translate="no">{taking.name}</span></span>
          <span className="shrink-0 tabular-nums">, {formatSize(taking.done)}{taking.total !== undefined && ` of ${formatSize(taking.total)}`}</span>
        </p>
        <Button size="sm" variant="outline" onClick={() => taking.stop.abort()}>Cancel</Button>
      </div>
    </div>
  );
  const parts = view === 'list' ? (
    <MemberList browser={browser!} view={list!} name={picked.name} disabled={busy} className={direct ? 'h-[clamp(180px,calc(100vh-630px),460px)] max-sm:h-[45vh]' : 'h-[min(320px,45vh)]'}
      onOpen={row => void openRow(row)} onOptions={row => void openRow(row, { options: true })} onWhole={() => members.show({ view: 'file', member: undefined })}>{unpacking}</MemberList>
  ) : view === 'looking' ? !taking && <p role="status" className="late text-ink-2">Looking for files inside {projectName(picked.name)}…</p> : <>
    {members.problem && <p role="alert">{members.problem} Only the whole file is available.</p>}
    {back}
    {(members.single || member?.packed) && (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className="min-w-0 truncate">{member ? <>Unpacked: <span translate="no" className="font-mono text-xs">{member.name}</span></> : 'This is the packed file.'}</p>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => member?.packed ? void openPacked(member.packed) : member ? members.show({ member: undefined }) : void openRow({ name: picked.name, index: 0 }, { options: true })}>
          {member ? `Open ${projectName(member.packed?.name.replace(/^.*\//, '') ?? picked.name)} as it is` : 'Open the file inside'}
        </Button>
      </div>
    )}
    {look && !place && <TargetProposals preview={preview} look={look} draft={draft} disabled={busy} onChoose={fillIn} />}
    <div ref={ways} className="grid gap-1">
      <TargetChoice draft={draft} onChange={change} preview={preview} ownBase={detected ? ownBase ?? null : undefined} mapped={mapped} length={size} disabled={busy}>
        <Field label="Analysis depth">
          {about => <Select {...about} value={depth} disabled={busy} onChange={event => {
            setLine(undefined);
            setDepth(Number(event.target.value));
          }}>
            <option value={0}>Skip automatic analysis</option>
            {stages.map((id, i) => <option key={id} value={i + 1}>{depthText(i + 1)}</option>)}
          </Select>}
        </Field>
      </TargetChoice>
      <Field label="Rizin options" className="mt-2" hint="As typed after rizin, for example -e bin.strings=false. The other choices here follow the line.">
        {about => <Input {...about} className="font-mono" autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={busy}
          value={line ?? lineOfForm({ ...choice, depth, writable, options: rest })} onChange={event => type(event.target.value)}
          onBlur={() => { if (!typed.problem && !problem) setLine(undefined); }} />}
      </Field>
      {refusal && <p role="alert" className="text-danger">{refusal}</p>}
    </div>
    <div>
      {(!direct || member) && <p className="flex"><span className="w-[124px] shrink-0 text-ink-2">Header preview</span><span className="min-w-0">{header && (header.join(', ') || (member ? format : itself) || noHeader) || 'Reading…'}</span></p>}
      {!!size && (detected?.problem ? <p role="alert">Rizin could not look at this file. {detected.problem}</p>
        : <FactTable detected={detected?.value} opened={differs ? opened?.value : undefined} />)}
      {!!size && !detected && <p role="status" className="sr-only">Rizin is looking at the file…</p>}
      {damage && <p role="alert" className="pt-1">{damage}</p>}
    </div>
    {member && !members.single && <p className="text-ink-2">The project and its exports contain only this file.</p>}
    {!members.container && !!size && <Button variant="outline" size="sm" className="justify-self-start" disabled={busy} onClick={members.search}>Look for files inside</Button>}
  </>;
  const privacy = (
    <PrivateChoice checked={temporary} disabled={busy} large={large} onChange={next => {
      onTemporary(next);
      setQuestion(undefined);
    }} />
  );
  const writing = (
    <Check label="Open for writing" checked={writable} disabled={busy} onChange={event => {
      setLine(undefined);
      setOpenWritable(event.target.checked);
    }}
      hint={(writable ? 'Write commands, the hex editor and scripts can change bytes at once.' : 'Bytes stay as they are until you unlock editing.') + ' The file on your disk is never changed. This choice is kept for the next file.'} />
  );
  const unsavedText = large ? 'open it without saving. It is then read from the disk, and your changes stay in memory until you export them.'
    : 'open it in memory and export what you want to keep.';
  const openUnsaved = (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void open({ inMemory: true })}>{large ? 'Open without saving' : 'Open in memory'}</Button>
  );
  const answers = <>
    {note && <p role="status" className="border-y border-rule py-3">{note}</p>}
    {view !== 'list' && unpacking}
    {matches && (
      <div role="group" aria-label="Saved projects of this file" className="grid gap-2 border-y border-rule py-3">
        <div>
          <p className="font-semibold">This file already has {matches.length === 1 ? 'a project' : `${matches.length} projects`}.</p>
          <p className="text-ink-2">Resume keeps names, comments and analysis. New project starts a separate history.</p>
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
        <Button size="sm" variant="outline" className="justify-self-start" onClick={() => void open({ again: true })} loading={busy}>New project</Button>
      </div>
    )}
    {reading && (
      <div className="grid gap-2">
        <p role="status">Saving the file in this browser…</p>
        <Progress label={'Saving ' + reading.file.name} value={reading.done} max={reading.file.size} />
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs text-ink-2">{formatSize(reading.done)} of {formatSize(reading.file.size)}</span>
          <Button size="sm" variant="outline" onClick={() => reading.stop.abort()}>Cancel</Button>
        </div>
      </div>
    )}
    {!!full && file && (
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
    {unsaved && file && (
      <div role="alert" className="grid gap-2 border-y border-rule py-3">
        <div>
          <p className="font-semibold [overflow-wrap:anywhere]">{projectName(file.name)} could not be saved in this browser.</p>
          <p className="text-ink-2">{unsaved} Try again, or {unsavedText}</p>
        </div>
        <div>{openUnsaved}</div>
      </div>
    )}
    {freeing && <FreeSpace needed={full} retry={() => open({ again: true })} onClose={() => setFreeing(false)} />}
  </>;
  const chosen = view === 'list' ? [...list!.chosen.values()] : [];
  const single = view === 'list' && !chosen.length ? list!.rows.get(list!.cursor) : undefined;
  const start = (skip: boolean) => {
    if (view === 'looking' || view === 'file' && unweighed && !skip) setEarly({ skip });
    else if (chosen.length) void openRows(chosen, skip);
    else if (single) void openRow(single, { skip });
    else void open({ skip });
  };
  const blocked = busy || !!refusal || undecided && !early || view === 'list' && !chosen.length && (!single || !!single.closed);
  const label = chosen.length ? chosen.length === 1 ? 'Open 1 file' : `Open ${chosen.length.toLocaleString()} files`
    : single?.kind?.container && !single.kind.packs ? 'Show its files' : single && !single.kind?.program ? 'Open' : depth ? 'Analyze' : 'Open';
  // which of the listed files the button means.
  const named = single && label + ' ' + single.name.replace(/^.*\//, '');
  // a question below has the main button for a while.
  const main = (
    <Button ref={button} variant={matches || full ? 'outline' : 'default'} className={cn(view === 'list' && 'min-w-[104px]')} aria-label={named} title={named}
      onClick={() => start(false)} disabled={blocked} loading={!!early || busy && !matches && !taking && !reading}>{label}</Button>
  );
  if (direct) return (
    <div ref={inner} className="grid grid-cols-1 gap-4">
      <div className="flex flex-wrap gap-2">
        {main}
        {depth > 0 && <Button variant="outline" disabled={blocked || !!early || !!single && !single.kind?.program} onClick={() => start(true)}>Open without analysis</Button>}
        {view !== 'list' && <Button variant="outline" className="aria-pressed:border-ink aria-pressed:bg-line aria-pressed:text-ink" aria-pressed={raw} disabled={busy || view === 'looking' || !size} onClick={toggleRaw}>As raw bytes</Button>}
      </div>
      {answers}
      {privacy}
      {writing}
      {parts}
    </div>
  );
  return frame!(<div ref={inner} className="grid grid-cols-1 gap-4">{parts}{privacy}{writing}{answers}</div>,
    <><span className="mr-auto text-xs text-ink-2">{writable ? 'Opens for writing' : 'Opens read-only'}</span>{children}{main}</>, view === 'list');
}

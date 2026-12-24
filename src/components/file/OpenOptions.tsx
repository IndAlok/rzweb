import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { toast } from '@/lib/toast';
import { Button, Progress } from '@/components/ui';
import { FreeSpace } from '@/components/file/FreeSpace';
import { MemberList } from '@/components/file/MemberList';
import { FactTable, TargetChoice } from '@/components/file/TargetChoice';
import { TargetProposals } from '@/components/file/TargetProposals';
import { useAnswer, useMembers, useTabLimit } from '@/hooks';
import { computeFileHash, createContext, listContextsForHash, type RzwebContext } from '@/lib/rizin';
import type { Member, Row } from '@/lib/rizin/containers';
import type { StoredFile } from '@/lib/rizin/contextStore';
import { fileHeader } from '@/lib/rizin/fileHeader';
import { importFile } from '@/lib/rizin/fileImport';
import { placeText } from '@/lib/rizin/library';
import { draftOf, emptyDraft, readDraft, type OpeningDraft } from '@/lib/rizin/rawMapping';
import { freeSpace } from '@/lib/rizin/storageSpace';
import { TargetPreview } from '@/lib/rizin/targetPreview';
import { isStorageFull } from '@/lib/rizin/transaction';
import { formatSize } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import { useTabStore } from '@/stores/tabStore';
import { checkFileSize, wholeFileBytes } from '../../../mcp/src/fileBytes';
import { projectName } from '../../../mcp/src/names';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';

const depthText = (depth: number) => depth ? `${depths[stages[depth - 1]].name} (${stages[depth - 1]})` : 'No analysis';

// a file and the way to open it.
interface Wanted {
  file: File;
  choice: ReturnType<typeof readDraft>;
  member?: Member;
}

interface Props {
  file: File | null;
  temporary: boolean;
  onTemporary: (temporary: boolean) => void;
  // the project whose file is opened in another way.
  source?: RzwebContext;
  onOpen: (file: LoadedFile) => void;
  openButton?: RefObject<HTMLButtonElement | null>;
  // more buttons beside the main one.
  children?: ReactNode;
}

export function OpenOptions({ file: picked, temporary, onTemporary, source, onOpen, openButton, children }: Props) {
  const usualDepth = useSettingsStore(({ noAnalysis, analysisDepth }) => noAnalysis ? 0 : analysisDepth);
  const [chosenDepth, setDepth] = useState<number>();
  const depth = chosenDepth ?? source?.analysisDepth ?? usualDepth;
  const [draft, setDraft] = useState(emptyDraft);
  const members = useMembers(picked);
  const { view, browser, member, taking } = members;
  // the files that the main button would open.
  const [rows, setRows] = useState<Row[]>([]);
  const limit = useTabLimit();
  const [header, setHeader] = useState<string[]>();
  const [looking, setLooking] = useState<{ file: File; engine: TargetPreview } | null>(null);
  // what stands in the way of a file: projects that it already has, or how much room is missing.
  const [question, setQuestion] = useState<{ file: File; matches?: RzwebContext[]; full?: number }>();
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState<{ done: number; stop: AbortController } | null>(null);
  const [freeing, setFreeing] = useState(false);

  // another file keeps the chosen target, but not what belongs to its own bytes.
  const [previous, setPrevious] = useState(picked);
  if (previous !== picked) {
    setPrevious(picked);
    setDepth(undefined);
    setRows([]);
  }
  const file = view === 'file' ? member?.file ?? picked : null;
  const size = file?.size ?? 0;
  const large = size > wholeFileBytes;
  const { matches, full = 0 } = question && question.file === file ? question : {};
  // the answers for the file before are not for this one.
  const preview = looking && looking.file === file ? looking.engine : null;

  const adjust = useCallback((next: Partial<OpeningDraft>) => setDraft(current => ({ ...current, ...next })), []);
  const change = (next: Partial<OpeningDraft>) => {
    adjust(next);
    setQuestion(undefined);
  };

  useEffect(() => {
    adjust({ regions: [], loadBase: '' });
    setHeader(undefined);
    if (!file) return;
    let active = true;
    file.slice(0, 65536).arrayBuffer().then(data => fileHeader(data) ?? ['No recognized header in the first 64 KiB'], () => ['Preview unavailable'])
      .then(text => { if (active) setHeader(text); });
    const engine = file.size ? new TargetPreview(file) : null;
    setLooking(engine && { file, engine });
    return () => {
      active = false;
      engine?.close();
    };
  }, [file, adjust]);

  const detected = useAnswer(preview, 'file', engine => engine.describe());
  const ownBase = detected?.value?.base;
  // what a container says about a file counts when the file does not say it itself.
  const place = detected?.value && !detected.value.format ? member?.place : undefined;
  useEffect(() => { if (place) adjust(draftOf(place)); }, [place, adjust]);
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
  useEffect(() => () => importing.current?.abort(), []);

  // a large file goes into the store while it is hashed.
  async function read<T>(file: File, add: (data: Uint8Array | StoredFile) => Promise<T>) {
    if (file.size <= wholeFileBytes) return add(new Uint8Array(await file.arrayBuffer()));
    const stop = importing.current = new AbortController();
    setReading({ done: 0, stop });
    try {
      return await importFile(file, { signal: stop.signal, onProgress: done => setReading({ done, stop }) }, add);
    } finally {
      setReading(null);
    }
  }

  // nothing when there is a question first.
  async function load({ file, choice, member }: Wanted, { again = !!source, inMemory = temporary } = {}): Promise<LoadedFile | undefined> {
    const { size } = file;
    checkFileSize(size);
    if (inMemory) {
      const data = size > wholeFileBytes ? file : new Uint8Array(await file.arrayBuffer());
      return {
        id: crypto.randomUUID(), name: projectName(file.name), data, tab: {}, size, loadedAt: Date.now(), temporary: true, analysisDepth: depth,
        text: member?.place?.text, ...choice,
      };
    }
    const add = async (data: Uint8Array | StoredFile) => {
      const found = again ? [] : await listContextsForHash(data instanceof Uint8Array ? await computeFileHash(data) : data.hash);
      if (found.length) {
        const wanted = placeText(choice);
        setQuestion({ file, matches: found.sort((a, b) => Number(placeText(b) === wanted) - Number(placeText(a) === wanted) || b.updatedAt - a.updatedAt) });
        return undefined;
      }
      return savedFile(await createContext({
        name: file.name, data, analysisDepth: depth, origin: source ? { kind: 'fork', name: source.name } : member?.origin, text: member?.place?.text, ...choice,
        notes: source?.notes, tags: source?.tags, searches: source?.searches, editedFrom: source?.editedFrom,
      }));
    };
    const [known] = matches ?? (source ? [source] : []);
    // a small one is just tried. firefox counts the room of removed rows only after it has refused a write.
    const missing = !known && size > wholeFileBytes ? size - await freeSpace() : 0;
    if (missing <= 0) {
      try {
        return await (known ? add({ hash: known.artifactHash, size }) : read(file, add));
      } catch (error) {
        if (!isStorageFull(error)) throw error;
      }
    }
    setQuestion({ file, full: Math.max(missing, 0) || size });
    return undefined;
  }

  async function attempt(work: () => Promise<LoadedFile | undefined>) {
    setBusy(true);
    try {
      const opened = await work();
      if (opened) onOpen(opened);
      return !!opened;
    } catch (error) {
      if (!importing.current?.signal.aborted) toast.error(error instanceof Error ? error.message : 'Unable to open the selected binary.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const open = (options?: Parameters<typeof load>[1]) => attempt(async () => {
    if (!file || !choice) return undefined;
    // whether the file opens that way can still be open.
    if (differs && !opened?.value) await preview?.describe(choice.target, choice.loadBase);
    return load({ file, choice, member }, options);
  });

  // a program opens at once, anything else shows its options first.
  const openRow = (row: Pick<Row, 'name' | 'index' | 'kind'>, options = !row.kind?.program) => attempt(async () => {
    const taken = await members.take(row);
    if (!taken) return undefined;
    members.show({ view: 'file', member: taken });
    return options ? undefined : load({ file: taken.file, choice: {}, member: taken });
  });

  // the first one is shown, the others wait in tabs or in the library.
  const openRows = () => attempt(async () => {
    const free = limit - useTabStore.getState().tabs.length;
    if (temporary && rows.length > free) throw new Error(`Up to ${limit} binaries can be open at once. Choose fewer files.`);
    const loaded: LoadedFile[] = [];
    for (const row of rows) {
      const taken = await members.take(row);
      if (!taken) break;
      const { file, place } = taken;
      const choice = place?.arch && !row.kind?.program ? readDraft(draftOf(place), file.size) : {};
      const added = await load({ file, choice, member: taken }, { again: true });
      if (!added) {
        members.show({ view: 'file', member: taken });
        if (loaded.length) toast.success(`${loaded.length === 1 ? '1 project was' : `${loaded.length} projects were`} added to the library before that.`);
        return undefined;
      }
      loaded.push(added);
    }
    const [first, ...others] = loaded;
    others.slice(0, Math.max(0, free - 1)).forEach(other => useTabStore.getState().openTab(other));
    if (others.length >= free) toast.success(`${loaded.length} projects were added to the library. Up to ${limit} binaries can be open at once.`);
    return first;
  });

  return (
    <>
      <p className="mt-2 text-xs text-muted-foreground">
        {temporary ? 'Files, commands and scripts stay in memory until you close this workspace. Export to keep a copy.' : 'Projects are saved in this browser.'}
        {temporary && large && ' This file is read from the disk while it is open. Do not move or change it.'}
      </p>
      {picked && view === 'looking' && !taking && <p role="status" className="mt-3 text-xs text-muted-foreground">Looking at {picked.name}…</p>}
      {picked && browser && view === 'list' && <MemberList browser={browser} name={picked.name} disabled={busy} onPick={setRows}
        onOpen={row => void openRow(row)} onOptions={row => void openRow(row, true)} onWhole={() => members.show({ view: 'file', member: undefined })} />}
      {taking && (
        <div className="mt-4 space-y-2 text-xs">
          <p role="status">Unpacking {taking.name}…</p>
          <Progress label={'Unpacking ' + taking.name} value={taking.done} max={taking.total ?? 0} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{formatSize(taking.done)}{taking.total !== undefined && ` of ${formatSize(taking.total)}`}</span>
            <Button size="sm" variant="outline" onClick={() => taking.stop.abort()}>Cancel</Button>
          </div>
        </div>
      )}
      {file && <div className="mt-3 space-y-2 rounded border p-3 text-xs">
        {members.problem && <p role="status">{members.problem} Only the whole file is available.</p>}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {member && <span className="min-w-0 break-all">{member.name}</span>}
          {members.single && <Button variant="link" size="sm" disabled={busy} onClick={() => void (member ? members.show({ member: undefined }) : openRow({ name: picked!.name, index: 0 }, true))}>
            {member ? `Open ${picked!.name} as it is` : 'Open the file inside'}
          </Button>}
          {members.container && !members.single && <Button variant="link" size="sm" disabled={busy} onClick={() => members.show({ view: 'list', member: undefined })}>Show all files inside</Button>}
          {!members.container && <Button variant="link" size="sm" disabled={busy} onClick={members.search}>Look for files inside</Button>}
        </p>
        <p><strong>Header preview</strong> · {header?.join(' · ') ?? 'Reading…'}</p>
        {detected?.value?.damage && <p role="status" className="text-warning">{detected.value.damage}</p>}
        {detected?.value ? <FactTable detected={detected.value} opened={differs ? opened?.value : undefined} />
          : !!size && <p role="status" className="text-muted-foreground">
            {detected?.problem ? 'Rizin could not look at this file. ' + detected.problem : 'Rizin is looking at the file…'}
          </p>}
        {detected?.value?.look && !place && <TargetProposals preview={preview} look={detected.value.look} draft={draft} disabled={busy} onChoose={change} />}
        <TargetChoice draft={draft} onChange={change} preview={preview} ownBase={ownBase} length={size} disabled={busy} />
        {refusal && <p role="alert" className="text-destructive">{refusal}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label>Analysis depth{' '}
            <select className="rounded border bg-background p-1" value={depth} disabled={busy}
              onChange={event => setDepth(Number(event.target.value))}>
              <option value={0}>Skip automatic analysis</option>
              {stages.map((id, i) => <option key={id} value={i + 1}>{depthText(i + 1)}</option>)}
            </select>
          </label>
          <span className="text-muted-foreground">Opens read-only</span>
        </div>
      </div>}
      {matches && (
        <div role="group" aria-label="Saved projects of this file" className="mt-4 rounded border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="text-xs font-medium text-foreground">
            This binary already has {matches.length === 1 ? 'a context' : `${matches.length} contexts`}.
          </p>
          <p className="mt-1 text-[10px] font-mono text-muted-foreground">
            Resume keeps names, comments, and analysis. New context starts a separate history.
          </p>
          <ul className="mt-3 max-h-48 space-y-2 overflow-auto">
            {matches.map(context => (
              <li key={context.id} className="flex flex-wrap items-center gap-2 text-xs">
                <Button size="sm" className="max-w-full" disabled={busy} onClick={() => onOpen(savedFile(context))}>
                  <span className="truncate">Resume {context.name}</span>
                </Button>
                <span className="text-muted-foreground">
                  {[placeText(context) ?? 'As detected', depthText(context.analysisDepth), new Date(context.updatedAt).toLocaleString()].join(' · ')}
                </span>
              </li>
            ))}
          </ul>
          <Button size="sm" variant="outline" className="mt-3" onClick={() => void open({ again: true })} loading={busy}>
            New context
          </Button>
        </div>
      )}
      {reading && file && (
        <div className="mt-4 space-y-2 text-xs">
          <p role="status">Saving {file.name} in this browser…</p>
          <Progress label={'Saving ' + file.name} value={reading.done} max={size} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{formatSize(reading.done)} of {formatSize(size)}</span>
            <Button size="sm" variant="outline" onClick={() => reading.stop.abort()}>Cancel</Button>
          </div>
        </div>
      )}
      {!!full && file && (
        <div role="alert" className="mt-4 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <p className="font-medium text-foreground">There is no room for {file.name} in this browser.</p>
          <p className="mt-1 text-muted-foreground">
            It has {formatSize(size)}{full < size && `, and this site can store ${formatSize(size - full)} more`}. Free space to save it as a project, or{' '}
            {large ? 'open it without saving. It is then read from the disk, and your changes stay in memory until you export them.'
              : 'open it in memory and export what you want to keep.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => setFreeing(true)}>Free space</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void open({ inMemory: true })}>
              {large ? 'Open without saving' : 'Open in memory'}
            </Button>
          </div>
        </div>
      )}
      {freeing && <FreeSpace needed={full || size} retry={() => open({ again: true })} onClose={() => setFreeing(false)} />}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={temporary} disabled={busy}
            onChange={event => {
              onTemporary(event.target.checked);
              setQuestion(undefined);
            }} />
          Private workspace
        </label>
        <div className="flex items-center gap-2">
          {children}
          <Button ref={openButton} onClick={() => void (file ? open() : rows.length > 1 ? openRows() : openRow(rows[0]))}
            disabled={!(file || rows.length) || busy || !!refusal} loading={busy && !matches}>
            {rows.length > 1 && !file ? `Open ${rows.length} files` : depth ? 'Analyze' : 'Open'}
          </Button>
        </div>
      </div>
    </>
  );
}

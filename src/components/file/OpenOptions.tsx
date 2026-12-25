import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { toast } from 'sonner';
import { Button, Progress } from '@/components/ui';
import { FreeSpace } from '@/components/file/FreeSpace';
import { FactTable, TargetChoice } from '@/components/file/TargetChoice';
import { useAnswer } from '@/hooks';
import { computeFileHash, createContext, listContexts, listContextsForHash, type RzwebContext } from '@/lib/rizin';
import type { StoredFile } from '@/lib/rizin/contextStore';
import { fileHeader } from '@/lib/rizin/fileHeader';
import { importFile } from '@/lib/rizin/fileImport';
import { fileMembers, type FileMember } from '@/lib/rizin/fileMembers';
import { placeText, reasonOf } from '@/lib/rizin/library';
import { readDraft, wayOf, type OpeningDraft } from '@/lib/rizin/rawMapping';
import { type Beginning, startOf } from '@/lib/rizin/startAgain';
import { freeSpace } from '@/lib/rizin/storageSpace';
import { TargetPreview } from '@/lib/rizin/targetPreview';
import { isStorageFull } from '@/lib/rizin/transaction';
import { formatSize } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import { checkFileSize, wholeFileBytes } from '../../../mcp/src/fileBytes';
import { projectName } from '../../../mcp/src/names';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';

const depthText = (depth: number) => depth ? `${depths[stages[depth - 1]].name} (${stages[depth - 1]})` : 'No analysis';

interface Props {
  file: File | null;
  temporary: boolean;
  onTemporary: (temporary: boolean) => void;
  // the project whose file is opened in another way.
  source?: RzwebContext;
  // what comes along from it.
  beginning?: Beginning;
  onOpen: (file: LoadedFile) => void;
  openButton?: RefObject<HTMLButtonElement | null>;
  // more buttons beside the main one.
  children?: ReactNode;
}

export function OpenOptions({ file: container, temporary, onTemporary, source, beginning, onOpen, openButton, children }: Props) {
  const usualDepth = useSettingsStore(({ noAnalysis, analysisDepth }) => noAnalysis ? 0 : analysisDepth);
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
  const file = useMemo(() => container && member
    ? new File([container.slice(member.offset, member.offset + member.length)], `${container.name} · ${member.name} @ 0x${member.offset.toString(16)}`)
    : container, [container, member]);
  const size = file?.size ?? 0;
  const large = size > wholeFileBytes;
  // the answers for the file before are not for this one.
  const preview = looking && looking.file === file ? looking.engine : null;

  const reconsider = useCallback(() => {
    setMatches(undefined);
    setFull(0);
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
    if (!container) return;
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
  useEffect(() => () => importing.current?.abort(), []);

  // a large file goes into the store while it is hashed.
  async function read<T>(add: (data: Uint8Array | StoredFile) => Promise<T>) {
    if (!large) return add(new Uint8Array(await file!.arrayBuffer()));
    const stop = importing.current = new AbortController();
    setReading({ done: 0, stop });
    try {
      return await importFile(file!, { signal: stop.signal, onProgress: done => setReading({ done, stop }) }, add);
    } finally {
      setReading(null);
    }
  }

  const [known] = matches ?? (source ? [source] : []);
  // a file that is saved already needs room only for its new project.
  const needed = known ? 2 ** 20 : size;

  async function open({ again = !!source, inMemory = temporary } = {}) {
    if (!file || !choice) return false;
    setBusy(true);
    try {
      checkFileSize(size);
      const start = beginning && startOf(beginning, { base: choice.loadBase, target: choice.target });
      // whether the file opens that way can still be open.
      if (differs && !opened?.value) await preview?.describe(choice.target, choice.loadBase);
      if (inMemory) {
        const data = large ? file : new Uint8Array(await file.arrayBuffer());
        onOpen({
          id: crypto.randomUUID(), name: projectName(file.name), data, tab: {}, size, loadedAt: Date.now(), temporary: true,
          artifactHash: data instanceof Uint8Array ? await computeFileHash(data) : undefined, analysisDepth: depth, start, ...choice,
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
          : member && container ? { kind: 'member' as const, name: container.name } : undefined;
        const context = await createContext({
          name: file.name, data, analysisDepth: depth, origin, ...choice,
          notes: source?.notes, tags: source?.tags, searches: source?.searches, text: source?.text, editedFrom: source?.editedFrom, ...start,
        });
        onOpen(savedFile(context));
        return true;
      };
      if (known) return await add({ hash: known.artifactHash, size });
      // a small one is just tried, the browser's numbers are too rough for it.
      const missing = large ? size - await freeSpace() : 0;
      if (missing > 0) {
        setFull(missing);
        return false;
      }
      return await read(add);
    } catch (error) {
      if (isStorageFull(error)) {
        const missing = needed - await freeSpace();
        setFull(missing > 0 ? missing : needed);
      } else if (!importing.current?.signal.aborted) toast.error(error instanceof Error ? error.message : 'Unable to open the selected binary.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="mt-2 text-xs text-muted-foreground">
        {temporary ? 'Files, commands and scripts stay in memory until you close this workspace. Export to keep a copy.' : 'Projects are saved in this browser.'}
        {temporary && large && ' This file is read from the disk while it is open. Do not move or change it.'}
      </p>
      {file && <div className="mt-3 space-y-2 rounded border p-3 text-xs">
        {membersProblem && <p role="status">{membersProblem} Only the whole file is available.</p>}
        {container && !!members?.length && (
          <label className="block">Object or slice
            <select className="mt-1 block w-full rounded border bg-background p-1"
              aria-label="Object or slice" value={memberIndex} disabled={busy}
              onChange={event => setMemberIndex(Number(event.target.value))}>
              <option value={-1}>Whole file</option>
              {members.map((part, index) => (
                <option value={index} key={part.offset}>
                  {part.name} · 0x{part.offset.toString(16)} · {formatSize(part.length)}
                </option>
              ))}
            </select>
            {member && <span className="text-muted-foreground">The project and its exports contain only this selection.</span>}
          </label>
        )}
        <p><strong>Header preview</strong> · {header?.join(' · ') ?? 'Reading…'}</p>
        {detected?.value?.damage && <p role="status" className="text-warning">{detected.value.damage}</p>}
        {detected?.value ? <FactTable detected={detected.value} opened={differs ? opened?.value : undefined} />
          : !!size && <p role="status" className="text-muted-foreground">
            {detected?.problem ? 'Rizin could not look at this file. ' + detected.problem : 'Rizin is looking at the file…'}
          </p>}
        <TargetChoice draft={draft} onChange={change} preview={preview} ownBase={ownBase} mapped={mapped} length={size} disabled={busy} />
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
          <Progress aria-label={'Saving ' + file.name} value={reading.done} max={size} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{formatSize(reading.done)} of {formatSize(size)}</span>
            <Button size="sm" variant="outline" onClick={() => reading.stop.abort()}>Cancel</Button>
          </div>
        </div>
      )}
      {!!full && file && (
        <div role="alert" className="mt-4 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <p className="font-medium text-foreground">There is no room for {known && 'another project of '}{file.name} in this browser.</p>
          <p className="mt-1 text-muted-foreground">
            {!known && `It has ${formatSize(size)}${full < size ? `, and this site can store ${formatSize(size - full)} more` : ''}. `}
            Free space to save it as a project, or{' '}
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
      {freeing && <FreeSpace needed={full || needed} retry={() => open({ again: true })} onClose={() => setFreeing(false)} />}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={temporary} disabled={busy}
            onChange={event => {
              onTemporary(event.target.checked);
              reconsider();
            }} />
          Private workspace
        </label>
        <div className="flex items-center gap-2">
          {children}
          <Button ref={openButton} onClick={() => void open()} disabled={!file || busy || !!refusal} loading={busy && !matches}>
            {depth ? 'Analyze' : 'Open'}
          </Button>
        </div>
      </div>
    </>
  );
}

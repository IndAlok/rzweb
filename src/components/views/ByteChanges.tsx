import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button, Select } from '@/components/ui';
import { useEngineData } from '@/hooks';
import { listContexts, listRevisionMeta, type RizinInstance } from '@/lib/rizin';
import { DIFF_PAGE } from '@/lib/rizin/changes';
import { reasonOf } from '@/lib/rizin/library';
import { Reading } from '@/components/file/Reading';
import { toast } from '@/lib/toast';
import { downloadBytes } from '@/lib/utils/download';
import { formatSize } from '@/lib/utils/format';
import { useTabStore } from '@/stores';
import { jsonFile } from '../../../mcp/src/exportManifest';

interface Props {
  rizin: RizinInstance;
  seek: (offset: number) => void;
  revision: number;
  editable: boolean;
  onReset: () => void;
  discard?: () => Promise<void>;
}

const states = { open: 'Initial project', analysis: 'Analysis', edits: 'Edits', manual: 'Snapshot', park: 'Park', restore: 'Restore' };

// the bytes that differ from the opened file, a saved state or another project.
export const ByteChanges = memo(function ByteChanges({ rizin, seek, revision, editable, onReset, discard }: Props) {
  const id = useTabStore(state => state.activeTabId);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof listRevisionMeta>>>([]);
  const [projects, setProjects] = useState<Awaited<ReturnType<typeof listContexts>>>([]);
  useEffect(() => {
    if (!id || rizin.temporary) return;
    let active = true;
    Promise.all([listRevisionMeta(id), listContexts()]).then(([rows, contexts]) => {
      if (!active) return;
      setSaved(rows);
      setProjects(contexts.filter(project => project.id !== id));
    }).catch(error => toast.error('The saved states could not be read.', { description: reasonOf(error) }));
    return () => { active = false; };
  }, [id, rizin, revision]);

  const [{ other, page }, setAsked] = useState({ other: '', page: 0 });
  const [projectId, revisionId] = other.split('/');
  const comparison = { projectId: projectId || undefined, revisionId: revisionId || undefined, page };
  const { value: diff, error } = useEngineData(rizin, `${other} ${page}`, revision, instance => instance.compareRevision(comparison));
  // fewer changes can leave nothing on a later page.
  useEffect(() => { if (page && diff && !diff.ranges.length) setAsked({ other, page: 0 }); }, [other, page, diff]);

  const [busy, setBusy] = useState<'save' | 'edit' | null>(null);
  const run = async (kind: 'save' | 'edit', task: () => Promise<void>) => {
    setBusy(kind);
    try {
      await task();
    } catch (failed) {
      toast.error(reasonOf(failed));
    }
    setBusy(null);
  };
  const save = (whole: boolean) => run('save', async () => {
    const { baseline, current, ...changes } = await rizin.compareRevision({ ...comparison, whole, named: true });
    const part = whole ? {} : { page: page + 1, pageSize: DIFF_PAGE, previewBytes: 16 };
    downloadBytes(jsonFile({ baseline, current, ...part, ...changes }), 'byte-changes.json');
  });
  const reset = () => run('edit', async () => {
    await rizin.resetImage();
    onReset();
    toast.success('Original bytes are back.', { description: rizin.edits.undo ? 'Undo brings your edits back.' : undefined });
  });

  // tab reaches one row, the arrows the others.
  const list = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const onKeyDown = (event: KeyboardEvent) => {
    const rows = [...list.current!.querySelectorAll<HTMLElement>('button')];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (to === undefined || at < 0) return;
    event.preventDefault();
    rows[Math.max(0, Math.min(to, rows.length - 1))].focus();
  };
  const ranges = diff?.ranges ?? [];
  return (
    <section aria-label="File differences" className="flex max-h-[40%] shrink-0 flex-col border-b border-rule">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 bg-chrome px-2 py-1">
        <label className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-ink-2">Compare with</span>
          <Select className="sm min-w-0" value={other} onChange={({ target }) => setAsked({ other: target.value, page: 0 })}>
            <option value="">Original bytes</option>
            {saved.map(({ id: key, reason, createdAt }) => <option key={key} value={'/' + key}>{states[reason]}, {new Date(createdAt).toLocaleString()}</option>)}
            {projects.length > 0 && <optgroup label="Other saved projects">
              {projects.map(({ id: key, name, fileSize, currentRevisionId }) => <option key={key} value={key + '/' + (currentRevisionId ?? '')}>{name} ({formatSize(fileSize)}, {key.slice(0, 6)})</option>)}
            </optgroup>}
          </Select>
        </label>
        <span role="status" className="mx-1.5 tabular-nums">
          {error ?? (diff ? `${diff.changed} changed bytes in ${diff.count} ranges` : <span className="late text-ink-2">Comparing…</span>)}
        </span>
        {((!diff && !error) || busy === 'save') && <Reading instance={rizin} />}
        <span className="ml-auto" />
        {diff?.truncated && <>
          <Button variant="ghost" size="sm" disabled={!page} onClick={() => setAsked({ other, page: page - 1 })}>Earlier ranges</Button>
          <span className="tabular-nums text-ink-2">Page {page + 1} of {Math.ceil(diff.count / DIFF_PAGE)}</span>
          <Button variant="ghost" size="sm" disabled={(page + 1) * DIFF_PAGE >= diff.count} onClick={() => setAsked({ other, page: page + 1 })}>Later ranges</Button>
        </>}
        {!!diff && <>
          <Button variant="ghost" size="sm" disabled={busy === 'save'} onClick={() => void save(false)}>Export previews</Button>
          <Button variant="ghost" size="sm" disabled={busy === 'save'} onClick={() => void save(true)}>Export all bytes</Button>
        </>}
        <Button variant="ghost" size="sm" disabled={busy === 'edit' || !editable || !rizin.changes.bytes} title={editable ? 'Names, comments and analysis stay' : 'Unlock editing first'}
          onClick={() => void reset()}>Reset to original</Button>
        {discard && <Button variant="ghost" size="sm" disabled={busy === 'edit'}
          title={rizin.temporary ? 'Opens the original file again' : 'Goes back to the last snapshot, or to the analysis before the first change'}
          onClick={() => void run('edit', discard)}>Discard changes</Button>}
      </div>
      {ranges.length > 0 && (
        <div ref={list} role="group" translate="no" aria-label="Changed ranges" className="code min-h-0 overflow-y-auto overscroll-contain border-t border-rule" onKeyDown={onKeyDown}>
          {ranges.map(({ offset, length, before, after }, index) => (
            <button key={offset} type="button" tabIndex={index === Math.min(current, ranges.length - 1) ? 0 : -1} aria-disabled={after === ''}
              title={after === '' ? 'Only present in the comparison file' : 'Jump to byte'}
              className="flex h-row w-full items-center gap-4 whitespace-pre px-2 text-left enabled:hover:bg-line focus-visible:-outline-offset-2 aria-disabled:cursor-default"
              onFocus={() => setCurrent(index)} onClick={() => { if (after !== '') seek(offset); }}>
              <span className="min-w-[10ch] shrink-0">0x{offset.toString(16)}</span>
              <span className="min-w-[8ch] shrink-0 text-right tabular-nums text-ink-2">{length.toLocaleString('en-US')} B</span>
              <span className="min-w-0 truncate">
                <span className="text-ink-2">{before || 'nothing'}</span>{' → '}{after ? <span className="text-danger">{after}</span> : 'nothing'}{length > 16 && ' …'}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
});

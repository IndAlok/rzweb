import { useEffect, useState } from 'react';
import { toast } from '@/lib/toast';
import { DIFF_PAGE, type ImageDiff } from '@/lib/rizin/changes';
import { listContexts, listRevisionMeta, type RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/library';
import { Reading } from '@/components/file/Reading';
import { useTabStore } from '@/stores';
import { downloadBytes } from '@/lib/utils/download';
import { jsonFile } from '../../../mcp/src/exportManifest';

interface Props {
  rizin: RizinInstance;
  seek: (offset: number) => void;
  revision: number;
  editable: boolean;
  onReset: () => void;
  discard?: () => Promise<void>;
}

export function ByteChanges({ rizin, seek, revision, editable, onReset, discard }: Props) {
  const id = useTabStore((state) => state.activeTabId);
  const [options, setOptions] = useState<Awaited<ReturnType<typeof listRevisionMeta>>>([]);
  const [projects, setProjects] = useState<Awaited<ReturnType<typeof listContexts>>>([]);
  const [page, setPage] = useState(0);
  const [selected, select] = useState('');
  const [projectId, revisionId] = selected.split('/');
  const [diff, setDiff] = useState<ImageDiff | null>(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (id && !rizin.temporary)
      void Promise.all([listRevisionMeta(id), listContexts()])
        .then(([rows, contexts]) => {
          if (active) {
            setOptions(rows);
            setProjects(contexts.filter((ctx) => ctx.id !== id));
          }
        })
        .catch((error) => toast.error(reasonOf(error)));
    return () => {
      active = false;
    };
  }, [id, rizin, revision]);
  useEffect(() => {
    let active = true;
    setDiff(null);
    setError('');
    void rizin
      .compareRevision({ projectId: projectId || undefined, revisionId: revisionId || undefined, page })
      .then((result) => {
        if (!active) return;
        if (page > 0 && !result.ranges.length) setPage(0);
        else setDiff(result);
      })
      .catch((error) => {
        if (active) setError(reasonOf(error));
      });
    return () => {
      active = false;
    };
  }, [projectId, revisionId, page, revision, rizin]);

  const save = async (whole: boolean) => {
    setExporting(true);
    try {
      const { baseline, current, ...changes } = await rizin.compareRevision({
        projectId: projectId || undefined,
        revisionId: revisionId || undefined,
        page,
        whole,
        named: true,
      });
      const part = whole ? {} : { page: page + 1, pageSize: DIFF_PAGE, previewBytes: 16 };
      downloadBytes(jsonFile({ baseline, current, ...part, ...changes }), 'byte-changes.json');
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setExporting(false);
    }
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    await rizin.resetImage();
    onReset();
    toast.success('Original bytes are back.', { description: rizin.edits.undo ? 'Undo brings your edits back.' : undefined });
  };

  return (
    <section aria-label="File differences" className="max-h-48 shrink-0 overflow-auto border-b text-xs">
      <div className="sticky top-0 flex flex-wrap items-center gap-3 bg-muted p-2">
        <label>
          Compare with{' '}
          <select
            className="rounded border bg-background p-1"
            value={selected}
            onChange={(e) => {
              select(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Original bytes</option>
            {options.map((item) => (
              <option key={item.id} value={'/' + item.id}>
                {item.reason} · {new Date(item.createdAt).toLocaleString()}
              </option>
            ))}
            {projects.length > 0 && (
              <optgroup label="Other saved projects">
                {projects.map((ctx) => (
                  <option key={ctx.id} value={ctx.id + '/' + (ctx.currentRevisionId ?? '')}>
                    {ctx.name} · {ctx.id.slice(0, 6)} · {ctx.fileSize} B
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <span role="status">
          {error || (diff ? `${diff.changed} changed bytes in ${diff.count} ranges` : 'Comparing…')}
        </span>
        {((!diff && !error) || exporting) && <Reading instance={rizin} />}
        {diff && (
          <>
            <button className="text-primary disabled:opacity-40" disabled={exporting} onClick={() => void save(false)}>
              Export previews
            </button>
            <button className="text-primary disabled:opacity-40" disabled={exporting} onClick={() => void save(true)}>
              {exporting ? 'Exporting…' : 'Export all bytes'}
            </button>
          </>
        )}
        <button
          className="text-primary disabled:opacity-40"
          disabled={busy || !editable || !rizin.changes.bytes}
          title={editable ? 'Names, comments and analysis stay' : 'Unlock editing first'}
          onClick={() => void run(reset)}
        >
          Reset to original
        </button>
        {discard && (
          <button
            className="text-primary disabled:opacity-40"
            disabled={busy}
            title={rizin.temporary ? 'Opens the original file again' : 'Goes back to the last snapshot, or to the analysis before the first change'}
            onClick={() => void run(discard)}
          >
            Discard changes
          </button>
        )}
        {diff?.truncated && (
          <>
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              Earlier ranges
            </button>
            <span>
              Page {page + 1} of {Math.ceil(diff.count / DIFF_PAGE)}
            </span>
            <button disabled={(page + 1) * DIFF_PAGE >= diff.count} onClick={() => setPage(page + 1)}>
              Later ranges
            </button>
          </>
        )}
      </div>
      {diff?.ranges.map((row) => (
        <button
          key={row.offset}
          className="block w-full whitespace-nowrap border-b p-2 text-left hover:bg-accent"
          disabled={row.after === ''}
          title={row.after === '' ? 'Only present in the comparison file' : 'Jump to byte'}
          onClick={() => seek(row.offset)}
        >
          <span className="text-primary">
            0x{row.offset.toString(16)} · {row.length} B
          </span>{' '}
          {row.before} → {row.after}
          {row.length > 16 && ' …'}
        </button>
      ))}
    </section>
  );
}

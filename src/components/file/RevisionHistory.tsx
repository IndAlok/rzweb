import { useEffect, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/Button';
import {
  deleteRevision, forkContext, getRevision, getStorageLimits, listContexts, listRevisionMeta, pinRevision, readLog, type RevisionMeta,
} from '@/lib/rizin/contextStore';
import { originText, reasonOf } from '@/lib/rizin/projectInfo';
import type { RzwebContext } from '@/lib/rizin';
import { counted, formatSize, plainText } from '@/lib/utils/format';
import { downloadBytes } from '@/lib/utils/download';

const labels = {
  open: 'Initial project', analysis: 'Analysis', edits: 'Edits',
  manual: 'Snapshot', park: 'Park', restore: 'Restore',
};

interface Props {
  contextId: string;
  disabled: boolean;
  restore?: (id: string, database: Uint8Array) => Promise<void>;
  // where a fork goes instead of the library.
  openFork?: (copy: RzwebContext) => void;
}

export function RevisionHistory({ contextId, disabled, restore, openFork }: Props) {
  const [history, setHistory] = useState<RevisionMeta[]>();
  const [log, setLog] = useState<NonNullable<Awaited<ReturnType<typeof readLog>>>>([]);
  const [autosaves, setAutosaves] = useState<number>();
  const [projects, setProjects] = useState<RzwebContext[]>([]);
  const [loadingError, setLoadingError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState(0);
  const refresh = () => setVersion((n) => n + 1);
  useEffect(() => {
    let ignore = false;
    void Promise.all([
      listRevisionMeta(contextId), listContexts(), readLog(contextId), getStorageLimits(),
    ]).then(([rows, contexts, lines = [], limits]) => {
      if (ignore) return;
      setHistory(rows);
      setLog(lines.reverse());
      setAutosaves(limits.autosaves);
      setProjects(contexts);
      setLoadingError('');
      setPage((p) => Math.min(p, Math.max(0, Math.ceil(rows.length / 20) - 1)));
    }).catch((error) => {
      if (!ignore) setLoadingError(reasonOf(error));
    });
    return () => { ignore = true; };
  }, [contextId, version]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  if (loadingError) return (
    <div role="alert" className="flex flex-wrap items-center gap-3 border-y border-rule py-2">
      <span className="min-w-0 flex-1 text-danger [overflow-wrap:anywhere]">{loadingError}</span><Button size="sm" variant="outline" onClick={refresh}>Retry</Button>
    </div>
  );
  if (!history) return <p role="status" className="late text-ink-2">Reading history…</p>;
  if (!history.length) return <p className="text-ink-2">No snapshots yet. The first one is saved with the first analysis.</p>;
  const locked = busy || disabled;
  const project = projects.find(({ id }) => id === contextId);
  const from = project && originText(project);
  // the name at the time of the copy is all that is left of a deleted project.
  const sourceOf = ({ kind, contextId: owner, revisionId }: NonNullable<NonNullable<RevisionMeta['identity']>['derivedFrom']>) => {
    if (kind === 'fork') return 'Copied from ' + plainText(projects.find(({ id }) => id === owner)?.name ?? project?.origin?.name ?? 'a deleted project');
    const saved = history.find(({ id }) => id === revisionId);
    return 'Restored from ' + (saved ? `${labels[saved.reason]} of ${new Date(saved.createdAt).toLocaleString()}` : 'a revision that was removed since');
  };
  const start = page * 20;
  return (
    <div className="grid grid-cols-1 gap-2">
      <p className="text-ink-2">
        {from && plainText(from) + '. '}RzWeb keeps the last {autosaves === 1 ? 'autosave' : <>{autosaves} autosaves</>}, all snapshots and pinned revisions, the initial project, and the analysis before the first change.
        {log.length > 0 && ' Older edits stay by name under All edits.'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto" role="status">{counted(history.length, 'revision')}, {formatSize(history.reduce((n, r) => n + r.payloadBytes, 0))}</span>
        {history.length > 20 && <>
          <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={start + 20 >= history.length} onClick={() => setPage(page + 1)}>Next</Button>
        </>}
        <Button size="sm" variant="outline" onClick={() => downloadBytes(
          new TextEncoder().encode(JSON.stringify({ contextId, revisions: history, log }, null, 2)), 'revision-history.json',
        )}>Export history</Button>
      </div>
      <div className="border-t border-rule" aria-busy={busy}>
        {history.slice(start, start + 20).map((rev) => {
          const head = rev.id === project?.currentRevisionId;
          const identity = rev.identity;
          const origin = identity?.derivedFrom;
          return (
            <article key={rev.id} className="grid grid-cols-1 gap-1 border-b border-rule py-2.5">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <strong className="font-semibold">{labels[rev.reason]}{head && ', current'}{rev.pinned && ', pinned'}</strong>
                <time dateTime={new Date(rev.createdAt).toISOString()} className="ml-auto text-ink-2">{new Date(rev.createdAt).toLocaleString()}</time>
              </div>
              {rev.change && <p className="[overflow-wrap:anywhere]">{plainText(rev.change)}</p>}
              {origin && <p className="[overflow-wrap:anywhere]">{sourceOf(origin)}</p>}
              <p className="text-ink-2">
                {formatSize(rev.payloadBytes)} stored, analysis depth {rev.achievedDepth ?? 'unknown'}
                {identity && (identity.workingHash === identity.originalHash ? ', original bytes' : ', edited bytes')}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Button size="sm" variant="outline" disabled={locked || !restore} onClick={() => void run(async () => {
                  const saved = await getRevision(rev.id);
                  if (!saved || saved.contextId !== contextId) throw new Error('Snapshot is no longer available.');
                  await restore?.(rev.id, saved.rzdb);
                  setPage(0);
                })}>Restore</Button>
                <Button size="sm" variant="outline" disabled={locked} onClick={() => void run(async () => {
                  const saved = await forkContext(contextId, undefined, rev.id);
                  if (!saved) throw new Error('Could not fork the snapshot.');
                  if (openFork) openFork(saved);
                  else toast.success('Added ' + saved.name + ' to the project library.');
                })}>Fork</Button>
                {!['manual', 'open'].includes(rev.reason) &&
                  <Button size="sm" variant="outline" disabled={locked} onClick={() =>
                    void run(() => pinRevision(contextId, rev.id, !rev.pinned))}>{rev.pinned ? 'Unpin' : 'Pin'}</Button>}
                {!head && !rev.pinned && <Button size="sm" variant="ghost" disabled={locked} onClick={async () => {
                  if (await confirmed(`Delete “${labels[rev.reason]}” of ${new Date(rev.createdAt).toLocaleString()}?`, {
                    accept: 'Delete', danger: true, text: 'This cannot be undone. The project and its other snapshots stay.',
                  }))
                    void run(() => deleteRevision(contextId, rev.id));
                }}>Delete</Button>}
              </div>
              <details>
                <summary className="w-fit cursor-pointer py-0.5 text-ink-2 pointer-coarse:py-3">Revision details</summary>
                <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 text-xs [&>dd]:font-mono [&>dt]:text-ink-2 [overflow-wrap:anywhere]">
                  <dt>ID</dt><dd>{rev.id}</dd>
                  {rev.parentId && <><dt>Parent</dt><dd>{rev.parentId}</dd></>}
                  {origin && <><dt>{origin.kind === 'fork' ? 'Forked from' : 'Restored from'}</dt><dd>{origin.contextId} / {origin.revisionId}</dd></>}
                  {identity ? <>
                    <dt>Original</dt><dd>{identity.originalHash}</dd>
                    <dt>Working</dt><dd>{identity.workingHash}</dd>
                    <dt>Database</dt><dd>{identity.databaseHash}</dd>
                    {identity.runtimeKey && <><dt>Engine</dt><dd>{identity.runtimeKey}</dd></>}
                  </> : <><dt>Legacy</dt><dd>Payload hashes unavailable</dd></>}
                </dl>
              </details>
            </article>
          );
        })}
      </div>
      {log.length > 0 && <details>
        <summary className="w-fit cursor-pointer py-0.5 pointer-coarse:py-3">All edits ({log.length})</summary>
        <ol aria-label="All edits" className="mt-1 border-t border-rule">
          {log.map(({ at, text }, i) => (
            <li key={i} className="flex gap-4 border-b border-rule py-1">
              <span className="shrink-0 text-ink-2">{new Date(at).toLocaleString()}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{plainText(text)}</span>
            </li>
          ))}
        </ol>
      </details>}
    </div>
  );
}

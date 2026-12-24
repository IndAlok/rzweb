import { useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { getCacheStats, readRecoverySource } from '@/lib/rizin/analysisCache';
import {
  storageReport, pruneAutomaticRevisions, planStorageCleanup, applyStorageCleanup, removeUnusedOriginal, listContexts,
} from '@/lib/rizin/contextStore';
import { exportLibrary, skippedText } from '@/lib/rizin/library';
import { recoverLegacyContext } from '@/lib/rizin/projectImport';
import { downloadBytes } from '@/lib/utils/download';
import { formatSize } from '@/lib/utils/format';

async function measure() {
  const [report, legacy, estimate, persisted] = await Promise.all([
    storageReport(), getCacheStats(),
    navigator.storage?.estimate?.().catch(() => undefined),
    navigator.storage?.persisted?.().catch(() => undefined),
  ]);
  const debug = report.projects.reduce((total, row) => total + row.debugBytes, 0);
  const revisions = report.projects.reduce((total, row) => total + row.bytes - row.debugBytes, 0);
  return { ...report, revisions, debug, estimate, persisted, legacy: legacy.unavailable ? null : legacy.totalBytes, candidates: legacy.entries };
}

type CacheEntry = Awaited<ReturnType<typeof measure>>['candidates'][number];

export function ProjectStorage({ onChange }: { onChange: () => void }) {
  const [report, setReport] = useState<Awaited<ReturnType<typeof measure>>>();
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState('');
  const budget = Math.floor(Number(target) * 1024 * 1024);
  const plan = report && target && Number.isSafeInteger(budget) && budget >= 0
    ? planStorageCleanup(report, budget) : null;

  async function requestPersistence() {
    setBusy(true);
    try {
      const granted = await navigator.storage.persist();
      if (!granted) toast.info('The browser did not grant persistent storage. Keep backups of important projects.');
      setReport(await measure());
    } catch (error) {
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function trim() {
    if (!plan?.count || !await confirmed(`Permanently remove ${plan.count} older autosaves from ${plan.groups.length} projects?`, {
      accept: 'Remove', danger: true, text: 'This cannot be undone.',
    })) return;
    setBusy(true);
    try {
      const count = await applyStorageCleanup(plan.groups);
      toast.success('Removed ' + count + ' older autosaves.');
      setTarget('');
      onChange();
      setReport(await measure());
    } catch (error) {
      setReport(undefined);
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function removeOriginal({ hash, fileName }: { hash: string; fileName: string }) {
    if (!await confirmed(`Permanently remove the stored file “${fileName}”?`, { accept: 'Remove', danger: true, text: 'No project uses it. This cannot be undone.' })) return;
    setBusy(true);
    try {
      await removeUnusedOriginal(hash);
      toast.success('Removed ' + fileName + '.');
      onChange();
      setReport(await measure());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function recover(entry: CacheEntry, name: string, original?: File) {
    setBusy(true);
    try {
      const project = await recoverLegacyContext(entry.hash, entry.timestamp, name,
        original && new Uint8Array(await original.arrayBuffer()));
      toast.success(`Saved project available as “${project.name}”.`);
      onChange();
      setReport(await measure());
    } catch (error) {
      toast.error(error instanceof DOMException && error.name === 'QuotaExceededError'
        ? 'Storage is full. Free space and retry. The cached copy is unchanged.'
        : error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveDatabase({ hash, fileName }: CacheEntry) {
    const database = (await readRecoverySource(hash))?.projectData;
    if (database?.length) downloadBytes(database, fileName + '.rzdb');
    else toast.error('The cache no longer holds this analysis. Refresh storage first.');
  }

  async function exportForEarlier() {
    setBusy(true);
    try {
      const { data, skipped } = await exportLibrary(await listContexts(), { legacy: true });
      downloadBytes(data, 'rzweb-projects-v1.zip');
      if (skipped.length) toast.warning(`${skipped.length} not exported`, { description: skippedText(skipped), duration: Infinity });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function refresh(project?: Awaited<ReturnType<typeof measure>>['projects'][number]) {
    if (project && !await confirmed(`Remove ${project.removable} older automatic revisions from “${project.name}”?`, {
      accept: 'Remove', danger: true, text: 'This cannot be undone. The current revision, original and manual snapshots will remain.',
    })) return;
    setBusy(true);
    try {
      if (project) {
        const count = await pruneAutomaticRevisions(project.id, project.head);
        toast.success(`Removed ${count} older automatic revisions.`);
        onChange();
      }
      setReport(await measure());
    } catch (error) {
      setReport(undefined);
      toast.error(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="my-2 text-xs"
      onToggle={(event) => {
        if (event.currentTarget.open) void refresh();
      }}
    >
      <summary className="cursor-pointer">Project storage</summary>
      <div className="mt-2 space-y-2 rounded border p-2">
        <button className="underline" disabled={busy} onClick={() => void refresh()}>
          {busy ? 'Measuring…' : 'Refresh storage'}
        </button>
        {report && (
          <>
            <p role="status">
              Unique originals {formatSize(report.originalBytes)} · Revision data{' '}
              {formatSize(report.revisions)}
              {report.debug > 0 && ' · Debug files ' + formatSize(report.debug)}
              {' · '}Legacy cache {report.legacy == null ? 'unavailable' : formatSize(report.legacy)}
            </p>
            <p className="text-muted-foreground">
              Includes archived projects. Payload sizes exclude browser overhead. Saved copies of the same
              original share its bytes.
            </p>
            {report.estimate?.quota != null && report.estimate.usage != null && (
              <p>Browser estimate for this site · {formatSize(report.estimate.usage)} of {formatSize(report.estimate.quota)}</p>
            )}
            {report.persisted != null && <p>
              {report.persisted ? 'Persistent storage granted.' : 'The browser may evict site data.'}{' '}
              {!report.persisted && typeof navigator.storage?.persist === 'function' &&
                <button className="underline" disabled={busy} onClick={() => void requestPersistence()}>Request persistent storage</button>}
            </p>}
            <details className="rounded border p-2">
              <summary className="cursor-pointer">Manage autosaves · {formatSize(report.totalBytes)} in saved projects</summary>
              <p className="my-2">Oldest autosaves go first. The analysis before the first change and the last save of an earlier version go last.
                Current, initial, manual and pinned revisions stay. Pinned projects are excluded.</p>
              <label>Target project storage (MiB){' '}
                <input type="number" min="0" step="any" value={target} disabled={busy}
                  className="w-24 rounded border bg-background px-1 py-0.5" onChange={event => setTarget(event.target.value)} />
              </label>
              {plan && <div role="status" className="mt-2 space-y-1">
                <p>{plan.count} older autosaves · Reclaim {formatSize(plan.reclaim)} · {formatSize(plan.remaining)} remaining</p>
                {plan.remaining > budget && <p>Protected data exceeds this target.</p>}
                <ul className="max-h-32 overflow-auto">
                  {plan.groups.map(group => <li key={group.contextId}>
                    {report.projects.find(item => item.id === group.contextId)?.name} · {group.contextId.slice(0, 6)} · {group.ids.length}
                  </li>)}
                </ul>
                {plan.count > 0 && <button disabled={busy} className="underline" onClick={() => void trim()}>
                  Remove selected autosaves
                </button>}
              </div>}
            </details>
            {report.unused.length > 0 && (
              <div className="space-y-1">
                <p><span className="font-semibold">Files without a project</span> · {report.unused.length} stored {report.unused.length === 1 ? 'original' : 'originals'} that no saved project uses.</p>
                <ul className="max-h-32 space-y-1 overflow-auto">
                  {report.unused.map(file => (
                    <li key={file.hash} className="flex flex-wrap justify-between gap-2">
                      <span className="break-all">{file.fileName} · {file.hash.slice(0, 12)} · {formatSize(file.fileSize)}</span>
                      <button disabled={busy} className="underline" aria-label={'Remove ' + file.fileName}
                        onClick={() => void removeOriginal(file)}>Remove</button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {report.candidates.length > 0 && (
              <fieldset disabled={busy} className="space-y-2">
                <legend className="font-semibold">Recover legacy files</legend>
                <p className="text-muted-foreground">
                  Recovery verifies the original and keeps the cache intact. An existing recovery keeps
                  its saved name. Files without a checkpoint need fresh analysis.
                </p>
                {report.candidates.map(entry => {
                  const known = report.projects.filter(project => project.artifactHash === entry.hash).map(project => project.name);
                  return <form key={entry.hash + entry.timestamp} className="flex flex-wrap items-center gap-2"
                    onSubmit={event => {
                      event.preventDefault();
                      void recover(entry, String(new FormData(event.currentTarget).get('name') ?? ''));
                    }}>
                    <span className="break-all">{entry.fileName} · {entry.hash.slice(0, 12)} · {formatSize(entry.fileSize)}
                      {known.length > 0 && ' · Already in the library as ' + known.join(', ')}
                      {!entry.hasOriginal && ' · The cache has lost the file itself'}</span>
                    <input name="name" aria-label={`Recovery name for ${entry.fileName}`} required maxLength={160}
                      className="min-w-0 flex-1 rounded border bg-background p-1"
                      defaultValue={entry.fileName + ' (recovered)'} />
                    {entry.hasOriginal ? <button type="submit" className="underline">Recover</button>
                      : <label>Choose the file to recover it{' '}
                        <input type="file" className="max-w-56" onChange={event => {
                          const { files, form } = event.currentTarget;
                          if (files?.[0]) void recover(entry, String(new FormData(form!).get('name') ?? ''), files[0]);
                        }} />
                      </label>}
                    {!entry.hasOriginal && entry.hasProject &&
                      <button type="button" className="underline" onClick={() => void saveDatabase(entry)}>Save .rzdb</button>}
                  </form>;
                })}
              </fieldset>
            )}
            {report.projects.length > 0 && <details className="rounded border p-2">
              <summary className="cursor-pointer">Go back to an earlier RzWeb</summary>
              <p className="my-2">Earlier versions cannot open this library. Export it as v1 project files, clear the site data
                in your browser and open the files there one by one. Clearing it deletes everything that is saved here, and v1 files
                hold only the current state. Projects with a chosen processor or base are left out and named. Keep them with
                Export matches.</p>
              <p className="my-2">The last save of the earlier version stays in the context history of each project until you delete it.</p>
              <button className="underline" disabled={busy} onClick={() => void exportForEarlier()}>Export library as v1</button>
            </details>}
            <ul className="max-h-48 space-y-2 overflow-auto">
              {report.projects.map((project) => (
                <li key={project.id} className="flex flex-wrap justify-between gap-2">
                  <span className="break-all">
                    {project.name} · {project.id.slice(0, 6)} · {project.count} revisions ·{' '}
                    {formatSize(project.bytes)}
                    {project.debugBytes > 0 && ' with ' + formatSize(project.debugBytes) + ' of debug files'}
                    {project.owners > 1 && ' · Original shared by ' + project.owners + ' projects'}
                    {project.protectedProject && ' · Protected'}
                  </span>
                  {project.removable > 0 && (
                    <button disabled={busy} className="underline" onClick={() => void refresh(project)}>
                      Remove {project.removable} old autosaves ({formatSize(project.reclaim)})
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </details>
  );
}

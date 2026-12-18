import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { noteShown } from '@/lib/failures';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { getCacheStats, readRecoverySource } from '@/lib/rizin/analysisCache';
import {
  storageReport, pruneAutomaticRevisions, planStorageCleanup, applyStorageCleanup, removeUnusedOriginal, listContexts,
} from '@/lib/rizin/contextStore';
import { earlierBytes, removeEarlier } from '@/lib/rizin/earlierProjects';
import { exportLibrary, lostText, reasonOf, skippedText } from '@/lib/rizin/library';
import { recoverLegacyContext } from '@/lib/rizin/projectImport';
import { cn } from '@/lib/utils';
import { downloadBytes } from '@/lib/utils/download';
import { counted, formatSize } from '@/lib/utils/format';
import { projectName } from '../../../mcp/src/names';

async function measure() {
  const [report, legacy, earlier, estimate, persisted] = await Promise.all([
    storageReport(), getCacheStats(), earlierBytes(),
    navigator.storage?.estimate?.().catch(() => undefined),
    navigator.storage?.persisted?.().catch(() => undefined),
  ]);
  const debug = report.projects.reduce((total, row) => total + row.debugBytes, 0);
  const revisions = report.projects.reduce((total, row) => total + row.bytes - row.debugBytes, 0);
  return { ...report, revisions, debug, earlier, estimate, persisted, legacy: legacy.unavailable ? null : legacy.totalBytes, candidates: legacy.entries };
}

const list = 'border-t border-rule';
const row = 'flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-1.5';

function Size({ of, children }: { of: string; children: ReactNode }) {
  return <><dt className="text-ink-2">{of}</dt><dd className="font-mono text-xs leading-5">{children}</dd></>;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary className="w-fit cursor-pointer py-0.5 pointer-coarse:py-3">{title}</summary>
      <div className="mt-2 grid grid-cols-1 gap-3">{children}</div>
    </details>
  );
}

type CacheEntry = Awaited<ReturnType<typeof measure>>['candidates'][number];

export function StorageReport({ onChange }: { onChange: () => void }) {
  const [report, setReport] = useState<Awaited<ReturnType<typeof measure>>>();
  const [busy, setBusy] = useState('Measuring…');
  const [exported, setExported] = useState<{ count: number; missing: number }>();
  const [target, setTarget] = useState('');
  const budget = Math.floor(Number(target) * 1024 * 1024);
  const plan = report && target && Number.isSafeInteger(budget) && budget >= 0
    ? planStorageCleanup(report, budget) : null;

  useEffect(() => {
    let ignore = false;
    measure().then(found => { if (!ignore) setReport(found); }, error => { if (!ignore) toast.error(reasonOf(error)); })
      .finally(() => setBusy(''));
    return () => { ignore = true; };
  }, []);

  async function requestPersistence() {
    setBusy('Asking the browser…');
    try {
      const granted = await navigator.storage.persist();
      if (!granted) toast.info('The browser did not agree to keep the projects. Export the important ones.');
      setReport(await measure());
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy('');
    }
  }

  async function trim() {
    if (!plan?.count || !await confirmed(`Permanently remove ${counted(plan.count, 'older autosave')} from ${counted(plan.groups.length, 'project')}?`, {
      accept: 'Remove', danger: true, text: 'This cannot be undone. The projects as they are now and your own snapshots stay.',
    })) return;
    setBusy('Removing…');
    try {
      const count = await applyStorageCleanup(plan.groups);
      toast.success(`Removed ${counted(count, 'older autosave')}.`);
      setTarget('');
      onChange();
      setReport(await measure());
    } catch (error) {
      setReport(undefined);
      toast.error(reasonOf(error));
    } finally {
      setBusy('');
    }
  }

  async function removeOriginal({ hash, fileName }: { hash: string; fileName: string }) {
    if (!await confirmed(`Permanently remove the stored file “${projectName(fileName)}”?`, { accept: 'Remove', danger: true, text: 'No project uses it. This cannot be undone. The file that you opened stays on your disk.' })) return;
    setBusy('Removing…');
    try {
      await removeUnusedOriginal(hash);
      toast.success('Removed ' + projectName(fileName) + '.');
      onChange();
      setReport(await measure());
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy('');
    }
  }

  async function removeOlder() {
    if (!await confirmed('Permanently remove the projects that are kept for an earlier RzWeb?', { accept: 'Remove', danger: true, text: 'This cannot be undone. The library here stays as it is. An earlier RzWeb at this address starts empty then.' })) return;
    setBusy('Removing…');
    try {
      await removeEarlier();
      toast.success('Removed the projects of the earlier RzWeb.');
      setReport(await measure());
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy('');
    }
  }

  async function recover(entry: CacheEntry, name: string, original?: File) {
    setBusy('Recovering…');
    try {
      const project = await recoverLegacyContext(entry.hash, entry.timestamp, name,
        original && new Uint8Array(await original.arrayBuffer()));
      toast.success(`Saved project available as “${project.name}”.`);
      onChange();
      setReport(await measure());
    } catch (error) {
      toast.error(error instanceof DOMException && error.name === 'QuotaExceededError'
        ? 'Storage is full. Free space and retry. The cached copy is unchanged.'
        : reasonOf(error));
    } finally {
      setBusy('');
    }
  }

  async function saveDatabase({ hash, fileName }: CacheEntry) {
    try {
      const database = (await readRecoverySource(hash))?.projectData;
      if (database?.length) downloadBytes(database, fileName + '.rzdb');
      else toast.error('This analysis is not stored any more. Refresh storage first.');
    } catch (error) {
      toast.error(reasonOf(error));
    }
  }

  async function exportForEarlier() {
    setBusy('Packing…');
    setExported(undefined);
    try {
      const { data, exported: count, skipped, reduced } = await exportLibrary(await listContexts(), { legacy: true });
      downloadBytes(data, 'rzweb-projects-v1.zip');
      setExported({ count, missing: skipped.length });
      if (skipped.length) {
        noteShown('library-export', skippedText(skipped));
        toast.warning(`${skipped.length} not exported`, { description: skippedText(skipped), duration: Infinity });
      }
      if (reduced.length) toast.warning(`${counted(reduced.length, 'project')} exported without everything`, { description: lostText(reduced), duration: Infinity });
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy('');
    }
  }

  async function refresh(project?: Awaited<ReturnType<typeof measure>>['projects'][number]) {
    if (project && !await confirmed(`Remove ${counted(project.removable, 'older autosave')} from “${project.name}”?`, {
      accept: 'Remove', danger: true, text: 'This cannot be undone. The current version, the first one and all snapshots stay.',
    })) return;
    setBusy(project ? 'Removing…' : 'Measuring…');
    try {
      if (project) {
        const count = await pruneAutomaticRevisions(project.id, project.head);
        toast.success(`Removed ${counted(count, 'older autosave')}.`);
        onChange();
      }
      setReport(await measure());
    } catch (error) {
      setReport(undefined);
      toast.error(reasonOf(error));
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="mt-2 grid max-w-3xl grid-cols-1 gap-4">
      <Button size="sm" variant="outline" className="justify-self-start" disabled={!!busy} onClick={() => void refresh()}>{busy || 'Refresh storage'}</Button>
      {report && (
        <>
          <div role="status">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6">
              <Size of="Original files">{formatSize(report.originalBytes)}</Size>
              <Size of="Saved versions">{formatSize(report.revisions)}</Size>
              {report.debug > 0 && <Size of="Debug files">{formatSize(report.debug)}</Size>}
              <Size of="Analysis cache of earlier versions">{report.legacy == null ? 'unavailable' : formatSize(report.legacy)}</Size>
              {report.earlier > 0 && <Size of="Projects kept for an earlier RzWeb">{formatSize(report.earlier)}</Size>}
              {report.estimate?.quota != null && report.estimate.usage != null &&
                <Size of="Browser estimate for this site">{formatSize(report.estimate.usage)} of {formatSize(report.estimate.quota)}</Size>}
            </dl>
            <p className="mt-1 text-ink-2">Archived projects are included, what the browser adds to them is not. Copies of the same original share its bytes.</p>
          </div>
          {report.persisted != null && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p>{report.persisted ? 'The browser keeps the projects until you delete them.' : 'The browser may delete the projects when space runs out.'}</p>
            {!report.persisted && typeof navigator.storage?.persist === 'function' &&
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void requestPersistence()}>Ask the browser to keep them</Button>}
          </div>}
          <Part title={`Manage autosaves, ${formatSize(report.totalBytes)} in saved projects`}>
            <p>Oldest autosaves go first. The analysis before the first change and the last save of an earlier version go last.
              The current version, the first one, snapshots and pinned versions stay. Pinned projects are excluded.</p>
            <label className="flex flex-wrap items-center gap-2">Size for all projects (MiB)
              <input type="number" min="0" step="any" value={target} disabled={!!busy} className="field sm w-24" onChange={event => setTarget(event.target.value)} />
            </label>
            {plan && <div role="status" className="grid gap-2">
              <p>{counted(plan.count, 'older autosave')} can go. That frees {formatSize(plan.reclaim)} and leaves {formatSize(plan.remaining)}.</p>
              {plan.remaining > budget && <p>What stays is larger than this size.</p>}
              {plan.groups.length > 0 && <ul className={cn(list, 'max-h-40 overflow-auto')}>
                {plan.groups.map(group => <li key={group.contextId} className={row}>
                  <span translate="no" className="min-w-0 flex-1 truncate font-mono">{projectName(report.projects.find(item => item.id === group.contextId)?.name ?? '')}</span>
                  <span className="font-mono text-xs text-ink-3">{group.contextId.slice(0, 6)}</span>
                  <span>{counted(group.ids.length, 'autosave')}</span>
                </li>)}
              </ul>}
              {plan.count > 0 && <Button size="sm" variant="outline" className="justify-self-start" disabled={!!busy} onClick={() => void trim()}>Remove selected autosaves</Button>}
            </div>}
            <ul className={cn(list, 'max-h-72 overflow-auto')}>
              {report.projects.map(project => (
                <li key={project.id} className={row}>
                  <span className="min-w-40 flex-1">
                    <span translate="no" className="block truncate font-mono" title={projectName(project.name)}>{projectName(project.name)}</span>
                    <span className="block text-xs text-ink-3">
                      {[counted(project.count, 'saved version'), project.debugBytes > 0 && formatSize(project.debugBytes) + ' of debug files',
                        project.owners > 1 && `original shared by ${project.owners} projects`, project.protectedProject && 'protected'].filter(Boolean).join(', ')}
                    </span>
                  </span>
                  <span className="font-mono text-xs text-ink-3">{project.id.slice(0, 6)}</span>
                  <span className="font-mono text-xs">{formatSize(project.bytes)}</span>
                  {project.removable > 0 && (
                    <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void refresh(project)}>Remove {counted(project.removable, 'old autosave')} ({formatSize(project.reclaim)})</Button>
                  )}
                </li>
              ))}
            </ul>
          </Part>
          {report.unused.length > 0 && (
            <section className="grid gap-2">
              <div>
                <h3 className="font-semibold">Files without a project</h3>
                <p className="text-ink-2">{report.unused.length === 1 ? 'No saved project uses this original.' : `No saved project uses these ${report.unused.length} originals.`}</p>
              </div>
              <ul className={cn(list, 'max-h-72 overflow-auto')}>
                {report.unused.map(file => (
                  <li key={file.hash} className={row}>
                    <span translate="no" className="min-w-40 flex-1 truncate font-mono" title={projectName(file.fileName)}>{projectName(file.fileName)}</span>
                    <span className="font-mono text-xs text-ink-3">{file.hash.slice(0, 12)}</span>
                    <span className="font-mono text-xs">{formatSize(file.fileSize)}</span>
                    <Button size="sm" variant="outline" disabled={!!busy} aria-label={'Remove ' + projectName(file.fileName)} onClick={() => void removeOriginal(file)}>Remove</Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {report.candidates.length > 0 && (
            <fieldset disabled={!!busy} className="grid min-w-0 gap-2">
              <legend className="font-semibold">Recover files of an earlier version</legend>
              <p className="text-ink-2">An earlier RzWeb kept these. Recovery checks the original and leaves the cache as it is. A file that was
                recovered before keeps its saved name. Files without a checkpoint need a new analysis.</p>
              <div className={list}>
                {report.candidates.map(entry => {
                  const known = report.projects.filter(project => project.artifactHash === entry.hash).map(project => projectName(project.name));
                  return <form key={entry.hash + entry.timestamp} className={row}
                    onSubmit={event => {
                      event.preventDefault();
                      void recover(entry, String(new FormData(event.currentTarget).get('name') ?? ''));
                    }}>
                    <span className="min-w-40 flex-1">
                      <span translate="no" className="block truncate font-mono" title={projectName(entry.fileName)}>{projectName(entry.fileName)}</span>
                      <span className="block text-xs text-ink-3">{entry.hash.slice(0, 12)}, {formatSize(entry.fileSize)}</span>
                      {known.length > 0 && <span className="block text-xs text-ink-2 [overflow-wrap:anywhere]">Already in the library as {known.join(', ')}</span>}
                      {!entry.hasOriginal && <span className="block text-xs text-ink-2">The cache has lost the file itself</span>}
                    </span>
                    <input name="name" aria-label={`Recovery name for ${projectName(entry.fileName)}`} required maxLength={160} className="field sm w-56 min-w-0 max-sm:w-full" defaultValue={projectName(entry.fileName) + ' (recovered)'} />
                    {entry.hasOriginal ? <Button type="submit" size="sm" variant="outline">Recover</Button>
                      : <label className="grid gap-1 text-xs">Choose the file to recover it
                        <input type="file" className="max-w-56" onChange={event => {
                          const { files, form } = event.currentTarget;
                          if (files?.[0]) void recover(entry, String(new FormData(form!).get('name') ?? ''), files[0]);
                        }} />
                      </label>}
                    {!entry.hasOriginal && entry.hasProject && <Button type="button" size="sm" variant="outline" onClick={() => void saveDatabase(entry)}>Save .rzdb</Button>}
                  </form>;
                })}
              </div>
            </fieldset>
          )}
          {(report.projects.length > 0 || report.earlier > 0) && <Part title="Go back to an earlier RzWeb">
            {report.earlier > 0 && <>
              <p>An earlier RzWeb at this address still shows the projects from before the update, as they were then. What you save there
                comes into this library on your next visit.</p>
              <Button size="sm" variant="outline" className="justify-self-start" disabled={!!busy} onClick={() => void removeOlder()}>Remove the projects kept for it ({formatSize(report.earlier)})</Button>
            </>}
            <p>Earlier versions do not show what was saved here since. Export it as v1 project files and open them there one by one.
              They hold the current state of each project. What does not fit is named after the export and in its projects.json.</p>
            <p>Earlier versions leave out references to addresses outside the file, and save only the last parameter of each function signature.
              This version restores the other parameters where it can.</p>
            <p>The last save of the earlier version stays in the history of each project until you delete it.</p>
            <Button size="sm" variant="outline" className="justify-self-start" disabled={!!busy} onClick={() => void exportForEarlier()}>Export library as v1</Button>
            {exported && <div role="status" className="grid gap-2">
              <p>The export was read back and holds {counted(exported.count, 'project')}.</p>
              <p>Keep everything here for now. Open the earlier version in a private window or another browser, open each file
                there and compare its names, comments and bytes.</p>
              {exported.missing > 0
                ? <p>Do not clear the site data. {counted(exported.missing, 'project')} {exported.missing === 1 ? 'is' : 'are'} only here. Keep them with
                  Export matches in the menu of the library.</p>
                : <p>When every file is right there, you can clear the site data in your browser. That deletes everything that is saved here.</p>}
            </div>}
          </Part>}
        </>
      )}
    </div>
  );
}

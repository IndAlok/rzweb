import { useEffect, useState } from 'react';
import { askText, confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui';
import { FreeSpace } from '@/components/file/FreeSpace';
import type { RizinInstance } from '@/lib/rizin';
import { getContext, listRevisionMeta } from '@/lib/rizin/contextStore';
import { reasonOf } from '@/lib/rizin/projectInfo';
import type { SaveIssue } from '@/lib/rizin/rizinProtocol';

interface RecoveryProps {
  instance: RizinInstance;
  id: string;
  name: string;
  exportProject: () => Promise<void>;
  fork: (name: string) => Promise<void>;
  reload: () => void;
}

export function SaveRecovery({ instance, id, name, exportProject, fork, reload }: RecoveryProps) {
  const [busy, setBusy] = useState(false);
  const [needed, setNeeded] = useState<number | null>(null);
  const [problem, setProblem] = useState<SaveIssue | null>(instance.saveIssue);

  useEffect(() => {
    let active = true;
    let previous = instance.head;
    let issue = instance.saveIssue;
    setProblem(issue);
    const stop = instance.onStateChanged(() => {
      if (instance.head === previous && issue === instance.saveIssue) return;
      previous = instance.head;
      issue = instance.saveIssue;
      setProblem(issue);
    });
    // Recheck when another window may have committed a newer revision.
    // A later save still compares heads inside the write transaction.
    async function check() {
      const head = instance.head;
      if (instance.failure || instance.saveIssue || !head) return;
      try {
        const project = await getContext(id);
        if (!active || head !== instance.head || instance.saveIssue) return;
        if (!project) setProblem({ kind: 'missing', message: 'This saved project was removed in another window.' });
        else if (project.currentRevisionId !== head) {
          setProblem({ kind: 'conflict', message: 'Another window has saved a newer revision of this project.' });
        }
      } catch (error) {
        if (active) setProblem({ kind: 'storage', message: reasonOf(error) });
      }
    }
    void check();
    window.addEventListener('focus', check);
    return () => {
      active = false;
      stop();
      window.removeEventListener('focus', check);
    };
  }, [id, instance]);

  if (!problem || instance.failure) return null;
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Recovery failed. Your project is still open.');
    } finally {
      setBusy(false);
    }
  }
  async function saveCopy() {
    const newName = (await askText('Name the copy of this window’s work', { value: name + ' (copy)' }))?.trim();
    if (newName) await fork(newName);
  }
  async function retry() {
    const saved = await instance.checkpoint();
    if (saved) toast.success('Saved a new revision');
    return saved;
  }
  // the size of the revision that did not fit is not known. the last one is close to it.
  async function freeSpace() {
    const [last] = await listRevisionMeta(id);
    setNeeded(Math.max(last?.payloadBytes ?? 0, instance.imageSize));
  }
  return (
    <section className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule bg-sheet py-2 pl-3 pr-2" aria-label="Save recovery">
      <div role="alert" className="min-w-48 flex-1 [overflow-wrap:anywhere]">
        <p className="font-semibold text-danger">{problem.message}</p>
        <p className="text-ink-2">Keep this window open until you have saved or exported your work.</p>
      </div>
      <Button disabled={busy} size="sm" onClick={() => void run(saveCopy)}>Save as new project</Button>
      <Button disabled={busy} size="sm" variant="outline" onClick={() => void run(exportProject)}>Export this copy</Button>
      {problem.kind === 'quota' &&
        <Button disabled={busy} size="sm" variant="outline" onClick={() => void run(freeSpace)}>Free space</Button>}
      {(problem.kind === 'quota' || problem.kind === 'storage') &&
        <Button disabled={busy} size="sm" variant="outline" onClick={() => void run(async () => { await retry(); })}>Retry save</Button>}
      {problem.kind !== 'missing' &&
        <Button disabled={busy} size="sm" variant="outline" onClick={() => void run(async () => {
          if (await confirmed('Reopen the latest saved revision?', { accept: 'Discard changes', danger: true, text: 'The changes in this window are lost.' })) reload();
        })}>Reload saved revision</Button>}
      {needed !== null && <FreeSpace needed={needed} retry={retry} exportCopy={exportProject} onClose={() => setNeeded(null)} />}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { askText, confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui';
import { FreeSpace } from '@/components/file/FreeSpace';
import type { RizinInstance } from '@/lib/rizin';
import { listRevisionMeta } from '@/lib/rizin/contextStore';
import { namedText, reasonOf } from '@/lib/reasons';
import { useEngineState } from '@/hooks';

interface RecoveryProps {
  instance: RizinInstance;
  id: string;
  name: string;
  exportProject: () => Promise<void>;
  fork: (name: string) => Promise<void>;
  reload: () => void;
}

const issueOf = (instance: RizinInstance | null) => ({ problem: instance?.saveIssue ?? null });

export function SaveRecovery({ instance, id, name, exportProject, fork, reload }: RecoveryProps) {
  const [busy, setBusy] = useState(false);
  const [needed, setNeeded] = useState<number | null>(null);
  const { problem } = useEngineState(instance, issueOf);

  useEffect(() => {
    const check = () => void instance.checkStored();
    check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [instance]);

  if (!problem || instance.failure) return null;
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy(false);
    }
  }
  async function saveCopy() {
    await askText('Name the copy of this window’s work', { value: name + ' (copy)', take: text => fork(namedText(text)) });
  }
  async function retry() {
    const saved = await instance.checkpoint();
    if (saved) toast.success('Saved a new version');
    return saved;
  }
  // the failed revision's size is unknown, the last one is close.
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
          if (await confirmed('Reopen the latest saved version?', { accept: 'Discard changes', danger: true, text: 'The changes in this window are lost.' })) reload();
        })}>Reload saved version</Button>}
      {needed !== null && <FreeSpace needed={needed} retry={retry} exportCopy={exportProject} onClose={() => setNeeded(null)} />}
    </section>
  );
}

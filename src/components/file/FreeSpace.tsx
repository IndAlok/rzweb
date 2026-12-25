import { useEffect, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui';
import { cacheQuestion } from '@/components/ui/cacheQuestion';
import { clearAnalysisCache } from '@/lib/rizin/analysisCache';
import { applyStorageCleanup, removeUnusedOriginal } from '@/lib/rizin/contextStore';
import { reasonOf } from '@/lib/rizin/library';
import { removableSpace } from '@/lib/rizin/storageSpace';
import { formatSize } from '@/lib/utils/format';

interface Props {
  // about what did not fit, in bytes.
  needed: number;
  // tries the write again. true when it fits now.
  retry: () => Promise<boolean>;
  onClose: () => void;
  // for the file or project that did not fit.
  exportCopy?: () => Promise<void>;
}

const files = (count: number) => count.toLocaleString() + (count === 1 ? ' file' : ' files');

export function FreeSpace({ needed, retry, onClose, exportCopy }: Props) {
  const [space, setSpace] = useState<Awaited<ReturnType<typeof removableSpace>>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    removableSpace(needed).then(found => { if (active) setSpace(found); }, error => { if (active) setMessage(reasonOf(error)); });
    return () => { active = false; };
  }, [needed]);

  async function remove({ title, text, action, bytes, task }: { title: string; text: string; action: string; bytes: number; task: () => Promise<unknown> }) {
    if (!await confirmed(title, { accept: action, danger: true, text })) return;
    setBusy(true);
    try {
      await task();
      if (await retry()) return onClose();
      setSpace(await removableSpace(needed));
      setMessage(`Removed ${formatSize(bytes)}. There is still not enough room.`);
    } catch (error) {
      toast.error(reasonOf(error));
    } finally {
      setBusy(false);
    }
  }

  const rows = !space ? [] : [
    !!space.cache.entryCount && {
      name: 'Analysis cache of earlier versions', bytes: space.cache.totalBytes, action: 'Clear cache',
      text: files(space.cache.entryCount) + '. Saved projects do not need it.',
      question: cacheQuestion(space.cache.entries, space.projectFiles), task: clearAnalysisCache,
    },
    !!space.unused.files.length && {
      name: 'Files without a project', bytes: space.unused.bytes, action: 'Remove files',
      text: files(space.unused.files.length) + '. No saved project uses them.',
      question: { title: `Permanently remove ${files(space.unused.files.length)} that no project uses?`, text: 'This cannot be undone.' },
      task: async () => { for (const { hash } of space.unused.files) await removeUnusedOriginal(hash); },
    },
    !!space.autosaves.count && {
      name: 'Older autosaves', bytes: space.autosaves.bytes, action: 'Remove autosaves',
      text: `The oldest ${space.autosaves.count} of ${space.autosaves.all}, from ${space.autosaves.groups.length} ${space.autosaves.groups.length === 1 ? 'project' : 'projects'}. ` +
        'Current revisions, snapshots and pinned projects stay.',
      question: { title: `Permanently remove ${space.autosaves.count} older autosaves?`, text: 'This cannot be undone.' },
      task: () => applyStorageCleanup(space.autosaves.groups),
    },
  ].filter(row => !!row);

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogContent aria-busy={busy}>
        <DialogHeader>
          <DialogTitle>Free space</DialogTitle>
          <DialogDescription>
            The browser has no room left for this site. About {formatSize(needed)} more is needed.
            {rows.length > 1 && ' Start at the top, with what you will miss least.'}
          </DialogDescription>
        </DialogHeader>
        {message && <p role="status" className="text-sm">{message}</p>}
        {!space && !message && <p role="status" className="text-sm text-muted-foreground">Measuring…</p>}
        <ul className="space-y-3 text-sm">
          {rows.map(({ name, bytes, action, text, question, task }) => (
            <li key={name} className="flex items-start justify-between gap-3">
              <div>
                <p><strong>{name}</strong> · {formatSize(bytes)}</p>
                <p className="text-xs text-muted-foreground">{text}</p>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void remove({ ...question, action, bytes, task })}>{action}</Button>
            </li>
          ))}
        </ul>
        {space && <p className="text-xs text-muted-foreground">
          {!rows.length && 'Nothing else can be removed without losing work. '}
          Projects that you no longer need can be deleted on the home page.
        </p>}
        {exportCopy && <Button size="sm" variant="outline" className="justify-self-start" disabled={busy}
          onClick={() => void exportCopy()}>Export this copy</Button>}
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { Button, Dialog, DialogPanel } from '@/components/ui';
import { cacheQuestion } from '@/components/ui/cacheQuestion';
import { clearAnalysisCache } from '@/lib/rizin/analysisCache';
import { applyStorageCleanup, removeUnusedOriginal } from '@/lib/rizin/contextStore';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { removableSpace } from '@/lib/rizin/storageSpace';
import { counted, formatSize } from '@/lib/utils/format';

interface Props {
  // about what did not fit, in bytes.
  needed: number;
  // tries the write again. true when it fits now.
  retry: () => Promise<boolean>;
  onClose: () => void;
  // for the file or project that did not fit.
  exportCopy?: () => Promise<void>;
}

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
      text: counted(space.cache.entryCount, 'file') + '. Saved projects do not need it.',
      question: cacheQuestion(space.cache.entries, space.projectFiles), task: clearAnalysisCache,
    },
    !!space.unused.files.length && {
      name: 'Files without a project', bytes: space.unused.bytes, action: 'Remove files',
      text: counted(space.unused.files.length, 'file') + '. No saved project uses them.',
      question: { title: `Permanently remove ${counted(space.unused.files.length, 'file')} that no project uses?`, text: 'This cannot be undone.' },
      task: async () => { for (const { hash } of space.unused.files) await removeUnusedOriginal(hash); },
    },
    !!space.autosaves.count && {
      name: 'Older autosaves', bytes: space.autosaves.bytes, action: 'Remove autosaves',
      text: `The oldest ${space.autosaves.count} of ${space.autosaves.all}, from ${counted(space.autosaves.groups.length, 'project')}. ` +
        'Current revisions, snapshots and pinned projects stay.',
      question: { title: `Permanently remove ${counted(space.autosaves.count, 'older autosave')}?`, text: 'This cannot be undone.' },
      task: () => applyStorageCleanup(space.autosaves.groups),
    },
  ].filter(row => !!row);

  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <DialogPanel aria-busy={busy} title="Free space"
        text={<>The browser has no room left for this site. About {formatSize(needed)} more is needed.{rows.length > 1 && ' Start at the top, with what you will miss least.'}</>}
        actions={exportCopy && <Button variant="outline" disabled={busy} onClick={() => void exportCopy()}>Export this copy</Button>}>
        {message ? <p role="status" className="pb-2">{message}</p> : !space && <p role="status" className="text-ink-2">Measuring…</p>}
        {rows.length > 0 && <ul>
          {rows.map(({ name, bytes, action, text, question, task }) => (
            <li key={name} className="flex items-start justify-between gap-4 border-t border-rule py-2.5">
              <div className="min-w-0">
                <p>{name}, <span className="tabular-nums">{formatSize(bytes)}</span></p>
                <p className="text-xs text-ink-2">{text}</p>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void remove({ ...question, action, bytes, task })}>{action}</Button>
            </li>
          ))}
        </ul>}
        {space && <p className="border-t border-rule pt-2.5 text-xs text-ink-2">
          {!rows.length && 'Nothing else can be removed without losing work. '}
          Projects that you no longer need can be deleted on the home page.
        </p>}
      </DialogPanel>
    </Dialog>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { getStorageLimits, setStorageLimits } from '@/lib/rizin/contextStore';
import { Button } from './Button';

const MB = 2 ** 20;
const box = 'h-8 w-24 rounded border border-border bg-background px-2 text-xs';

export function StorageLimits() {
  const [saved, setSaved] = useState({ autosaves: '', limit: '' });
  const [draft, setDraft] = useState(saved);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let active = true;
    getStorageLimits().then(({ autosaves, bytes }) => {
      if (!active) return;
      const found = { autosaves: String(autosaves), limit: bytes === null ? '' : String(bytes / MB) };
      setSaved(found);
      setDraft(found);
    }, error => { if (active) setProblem(error instanceof Error ? error.message : String(error)); });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    try {
      await setStorageLimits({ autosaves: Number(draft.autosaves), bytes: draft.limit.trim() ? Math.round(Number(draft.limit) * MB) : null });
      setSaved(draft);
      setProblem('');
      toast.success('Storage limits saved. They count from the next save on.');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <form className="space-y-3 border-t border-border pt-4" onSubmit={event => void save(event)}>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <label htmlFor="kept-autosaves" className="text-sm font-medium">Autosaves per project</label>
          <p className="text-[10px] text-muted-foreground">Older ones are removed. Snapshots, pinned revisions, the initial project and the analysis before the first change stay.</p>
        </div>
        <input id="kept-autosaves" type="number" min="1" max="100" required className={box} value={draft.autosaves}
          onChange={event => setDraft({ ...draft, autosaves: event.target.value })} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <label htmlFor="storage-limit" className="text-sm font-medium">Storage limit (MB)</label>
          <p className="text-[10px] text-muted-foreground">Above it, the oldest autosaves of all projects that are not pinned go first. Empty means no limit.</p>
        </div>
        <input id="storage-limit" type="number" min="1" step="any" placeholder="None" className={box} value={draft.limit}
          onChange={event => setDraft({ ...draft, limit: event.target.value })} />
      </div>
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
      <Button type="submit" size="sm" variant="outline"
        disabled={!saved.autosaves || (draft.autosaves === saved.autosaves && draft.limit === saved.limit)}>Save limits</Button>
    </form>
  );
}

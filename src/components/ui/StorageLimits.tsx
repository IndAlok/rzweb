import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { toast } from '@/lib/toast';
import { getStorageLimits, setStorageLimits } from '@/lib/rizin/contextStore';
import { setting } from '@/lib/settingNames';
import { Button } from './Button';
import { Input } from './Input';
import { SettingRow } from './SettingRow';

const MB = 2 ** 20;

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

  const amount = (name: keyof typeof draft, id: string) => ({
    id, type: 'number', min: 1, 'aria-describedby': id + '-hint', className: 'sm w-24', value: draft[name],
    onChange: (event: ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, [name]: event.target.value }),
  });

  return (
    <form onSubmit={event => void save(event)}>
      <SettingRow {...setting('kept-autosaves')}
        hint="Older ones are removed. Snapshots, pinned revisions, the initial project and the analysis before the first change stay.">
        <div className="shrink-0"><Input {...amount('autosaves', 'kept-autosaves')} max={100} required /></div>
      </SettingRow>
      <SettingRow {...setting('storage-limit')}
        hint="Above it, the oldest autosaves of all projects that are not pinned go first. Empty means no limit.">
        <div className="shrink-0"><Input {...amount('limit', 'storage-limit')} step="any" placeholder="None" /></div>
      </SettingRow>
      <div className="flex items-center justify-end gap-3 pb-3">
        {problem && <p role="alert" className="text-danger">{problem}</p>}
        <Button type="submit" size="sm" variant="outline"
          disabled={!saved.autosaves || (draft.autosaves === saved.autosaves && draft.limit === saved.limit)}>Save limits</Button>
      </div>
    </form>
  );
}

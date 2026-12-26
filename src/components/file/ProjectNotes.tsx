import { notesLimit } from '../../../mcp/src/projectExtras';
import { useNotes } from '@/hooks';

export function ProjectNotes({ contextId, temporary = false }: { contextId: string; temporary?: boolean }) {
  const { text, error, change } = useNotes(contextId, temporary);
  return (
    <div className="space-y-1 text-xs">
      <label className="block">Notes
        <textarea rows={4} maxLength={notesLimit} disabled={text === undefined} value={text ?? ''}
          onChange={event => void change(event.target.value)} className="field mt-1 block w-full resize-y text-sm" />
      </label>
      {error ? <p role="alert" className="text-danger">{error}</p>
        : <p className="text-ink-2">{temporary ? 'Kept until this file is closed.' : 'Saved as you type. Notes belong to the project, not to a saved version.'}</p>}
    </div>
  );
}

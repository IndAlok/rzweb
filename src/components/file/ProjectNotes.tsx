import { useEffect, useRef, useState } from 'react';
import { notesLimit } from '../../../mcp/src/projectExtras';
import { getContext, saveNotes } from '@/lib/rizin/contextStore';

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function ProjectNotes({ contextId }: { contextId: string }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState('');
  const saved = useRef('');
  const saves = useRef(Promise.resolve());

  useEffect(() => {
    let ignore = false;
    void getContext(contextId).then((project) => {
      if (ignore) return;
      saved.current = project?.notes ?? '';
      setText(saved.current);
    }).catch((failure) => {
      if (!ignore) setError(reason(failure));
    });
    return () => { ignore = true; };
  }, [contextId]);

  // every change is saved, one after another. a failed one is part of the next.
  const change = (next: string) => {
    setText(next);
    saves.current = saves.current.then(async () => {
      await saveNotes(contextId, next, saved.current);
      saved.current = next;
      setError('');
    }).catch((failure) => setError('The last change is not saved. ' + reason(failure)));
  };

  return (
    <div className="space-y-1 text-xs">
      <label className="block">Notes
        <textarea rows={4} maxLength={notesLimit} disabled={text === undefined} value={text ?? ''}
          onChange={(event) => change(event.target.value)} className="mt-1 w-full rounded border bg-background p-2 text-sm" />
      </label>
      {error ? <p role="alert" className="text-destructive">{error}</p>
        : <p className="text-muted-foreground">Saved as you type. Notes belong to the project, not to a revision.</p>}
    </div>
  );
}

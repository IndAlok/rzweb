import { useLayoutEffect, useRef } from 'react';
import { composes, linesKeys, savesLines } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { HiddenNote } from '@/components/ui/HiddenNote';

interface Props {
  value: string;
  changed: boolean;
  saving: boolean;
  problem?: string;
  top: number;
  left: number;
  room: number;
  rowHeight: number;
  onChange: (value: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  onClose: () => void;
}

const MOST_ROWS = 12;
const button = 'shrink-0 px-2 font-sans text-sm text-ink-2 hover:bg-line hover:text-ink disabled:hover:bg-transparent disabled:hover:text-ink-2';

// edits an instruction's comment in place, growing over the rows below.
export function CommentField({ value, changed, saving, problem, top, left, room, rowHeight, onChange, onSave, onDiscard, onClose }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  // grows to the text height. the border is not part of it.
  useLayoutEffect(() => {
    const { style } = field.current!;
    style.height = '0';
    style.height = Math.min(MOST_ROWS * rowHeight, field.current!.scrollHeight) + 2 + 'px';
  }, [value, room, left, rowHeight]);
  const keys = linesKeys('Save', true);
  return (
    <div role="gridcell" translate="yes" data-field="" className="absolute flex items-start bg-sheet" style={{ top, left: left + 'ch', width: Math.min(90, room - left - 1) + 'ch' }}>
      <textarea ref={field} aria-label="Instruction comment" readOnly={saving} value={value} aria-invalid={problem ? true : undefined} aria-describedby="comment-note" spellCheck={false} rows={1}
        placeholder="Leave empty to clear."
        className="code -mt-px block min-w-0 flex-1 resize-none overflow-y-auto overflow-x-hidden whitespace-pre-wrap border border-edge bg-raised px-[1ch] py-0 text-ink outline-none [overflow-wrap:anywhere] focus:border-ink"
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (composes(event.nativeEvent)) return;
          event.stopPropagation();
          if (saving) return;
          if (savesLines(event)) {
            event.preventDefault();
            onSave();
          } else if (event.key === 'Escape') onClose();
        }} />
      <button type="button" disabled={saving} className={button} style={{ height: rowHeight }} onClick={onSave}>
        {saving ? 'Saving…' : value ? 'Save comment' : 'Clear comment'}
      </button>
      <button type="button" disabled={saving} className={button} style={{ height: rowHeight }} onClick={onDiscard}>{changed ? 'Discard' : 'Cancel'}</button>
      <div className="absolute left-0 top-full border border-edge bg-raised px-2 py-0.5 font-sans text-xs empty:hidden">
        {(problem || keys) && <p id="comment-note" role={problem ? 'alert' : undefined} className={cn('[overflow-wrap:anywhere]', problem ? 'text-danger' : 'text-ink-2')}>{problem || keys}</p>}
        <HiddenNote text={value} className="" />
      </div>
    </div>
  );
}

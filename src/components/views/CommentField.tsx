import { useLayoutEffect, useRef } from 'react';
import { composes } from '@/lib/shortcuts';

interface Props {
  value: string;
  saving: boolean;
  // why it was not saved.
  problem?: string;
  // in pixels and characters inside the row.
  top: number;
  left: number;
  room: number;
  rowHeight: number;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

// a longer comment scrolls.
const MOST_ROWS = 12;
const button = 'shrink-0 px-2 font-sans text-sm text-ink-2 hover:bg-line hover:text-ink disabled:hover:bg-transparent disabled:hover:text-ink-2';

// the comment of an instruction, edited where it stands. it grows over the rows below.
export function CommentField({ value, saving, problem, top, left, room, rowHeight, onChange, onSave, onCancel }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  // as high as its text. the border is not part of the text.
  useLayoutEffect(() => {
    const { style } = field.current!;
    style.height = '0';
    style.height = Math.min(MOST_ROWS * rowHeight, field.current!.scrollHeight) + 2 + 'px';
  }, [value, room, left, rowHeight]);
  return (
    <div role="gridcell" translate="yes" data-field="" className="absolute flex items-start bg-sheet" style={{ top, left: left + 'ch', width: Math.min(90, room - left - 1) + 'ch' }}>
      <textarea ref={field} aria-label="Instruction comment" readOnly={saving} value={value} aria-invalid={problem ? true : undefined} aria-describedby={problem ? 'comment-problem' : undefined} spellCheck={false} rows={1}
        placeholder="Shift+Enter for a new line. Leave empty to clear."
        className="code -mt-px block min-w-0 flex-1 resize-none overflow-y-auto overflow-x-hidden whitespace-pre-wrap border border-edge bg-raised px-[1ch] py-0 text-ink outline-none [overflow-wrap:anywhere] focus:border-ink"
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (composes(event.nativeEvent)) return;
          event.stopPropagation();
          if (saving) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            onSave();
          } else if (event.key === 'Escape') onCancel();
        }} />
      <button type="button" disabled={saving} className={button} style={{ height: rowHeight }} onClick={onSave}>
        {saving ? 'Saving…' : value ? 'Save comment' : 'Clear comment'}
      </button>
      <button type="button" disabled={saving} className={button} style={{ height: rowHeight }} onClick={onCancel}>Cancel</button>
      {problem && <p id="comment-problem" role="alert" className="absolute left-0 top-full border border-edge bg-raised px-2 py-1 font-sans text-xs text-danger [overflow-wrap:anywhere]">{problem}</p>}
    </div>
  );
}

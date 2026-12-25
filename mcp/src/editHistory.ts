import { sameBytes, type FileBytes } from './fileBytes.js';

export type EditDirection = 'undo' | 'redo';

export interface Edit {
  offset: number;
  before: Uint8Array;
  after: Uint8Array;
}

export interface EditSnapshot {
  edits: Edit[];
  index: number;
}

// stores only the span that each edit touched.
export class EditHistory {
  private edits: Edit[] = [];
  private index = 0;
  constructor(private readonly budget = 8 * 1024 * 1024) {}

  get state() {
    return { undo: this.index > 0, redo: this.index < this.edits.length };
  }
  reset() {
    this.edits = [];
    this.index = 0;
  }

  snapshot(): EditSnapshot | undefined {
    return this.edits.length ? { edits: this.edits.slice(), index: this.index } : undefined;
  }

  restore(snapshot: EditSnapshot | undefined, image: FileBytes) {
    this.reset();
    if (!snapshot) return;
    const { edits, index } = snapshot;
    const invalid = () => new Error('Invalid saved edit history.');
    if (
      !Array.isArray(edits) ||
      edits.length > 256 ||
      !Number.isInteger(index) ||
      index < 0 ||
      index > edits.length
    )
      throw invalid();
    let cost = 0;
    for (const { offset, before, after } of edits) {
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !(before instanceof Uint8Array) ||
        !(after instanceof Uint8Array) ||
        (!before.length && !after.length)
      )
        throw invalid();
      cost += before.length + after.length;
    }
    if (cost > this.budget) throw invalid();
    // Verify both sides of the cursor, including edits with overlapping spans.
    const file = image.copy();
    function check(edit: Edit, undo: boolean) {
      const { offset, before, after } = edit;
      const from = undo ? after : before;
      const to = undo ? before : after;
      const end = offset + from.length;
      if (end > file.size || (from.length !== to.length && end !== file.size)) throw invalid();
      if (!sameBytes(file.slice(offset, end), from)) throw invalid();
      const size = file.size + to.length - from.length;
      if (!size) throw invalid();
      file.resize(size).write(offset, to);
    }
    for (let i = index - 1; i >= 0; i--) check(edits[i], true);
    for (const edit of edits) check(edit, false);
    this.edits = edits.slice();
    this.index = index;
  }

  // 'dropped' means the edit is too large to undo and took the steps before it along.
  record(before: FileBytes, after: FileBytes): 'same' | 'kept' | 'dropped' {
    const span = before.span(after);
    if (!span) return 'same';
    const [offset, end] = span;
    if (Math.min(before.size, end) + Math.min(after.size, end) - 2 * offset > this.budget) {
      this.reset();
      return 'dropped';
    }
    this.edits.length = this.index;
    this.edits.push({ offset, before: before.slice(offset, end), after: after.slice(offset, end) });
    let cost = this.edits.reduce((n, edit) => n + edit.before.length + edit.after.length, 0);
    while (cost > this.budget || this.edits.length > 256) {
      const removed = this.edits.shift()!;
      cost -= removed.before.length + removed.after.length;
    }
    this.index = this.edits.length;
    return 'kept';
  }

  apply(direction: EditDirection, write: (offset: number, data: Uint8Array, replaced: number) => void) {
    const undo = direction === 'undo';
    const edit = this.edits[undo ? this.index - 1 : this.index];
    if (!edit) throw new Error('No edit to ' + direction);
    write(edit.offset, undo ? edit.before : edit.after, undo ? edit.after.length : edit.before.length);
    this.index += undo ? -1 : 1;
    return edit.offset;
  }
}

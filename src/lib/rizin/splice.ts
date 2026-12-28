import { CHUNK, wholeFileBytes, type FileBytes } from '../../../mcp/src/fileBytes';

// replaces bytes with the pattern repeated to size. the rest shifts.
export function spliced(image: FileBytes, offset: number, removed: number, size: number, pattern: Uint8Array): FileBytes {
  if (![offset, removed, size].every(count => Number.isSafeInteger(count) && count >= 0) || offset + removed > image.size || (size && !pattern.length)) {
    throw new Error('Edit is out of range.');
  }
  const moved = size - removed;
  const total = image.size + moved;
  if (!total) throw new Error('A file must keep at least one byte.');
  // a larger tail would not fit in memory.
  if (moved && image.size - offset - removed > wholeFileBytes) throw new Error('More than 100 MiB would have to move. Choose a place closer to the end of the file.');
  if (size > wholeFileBytes) throw new Error('Write at most 100 MiB at once.');
  const next = image.copy();
  if (moved) {
    next.resize(total);
    for (let at = offset + removed; at < image.size; at += CHUNK) next.write(at + moved, image.slice(at, at + CHUNK));
  }
  // whole repetitions per step.
  const piece = new Uint8Array(Math.min(size, Math.max(1, Math.floor(CHUNK / pattern.length)) * pattern.length));
  for (let i = 0; i < piece.length; i++) piece[i] = pattern[i % pattern.length];
  for (let done = 0; done < size; done += piece.length) next.write(offset + done, piece.subarray(0, size - done));
  return next;
}

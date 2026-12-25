import { CHUNK, wholeFileBytes, type FileBytes } from '../../../mcp/src/fileBytes';

// a file with a pattern in the place of some bytes, repeated until it has the size. what follows them moves.
export function spliced(image: FileBytes, offset: number, removed: number, size: number, pattern: Uint8Array): FileBytes {
  if (![offset, removed, size].every(count => Number.isSafeInteger(count) && count >= 0) || offset + removed > image.size || (size && !pattern.length)) {
    throw new Error('Edit is out of range.');
  }
  const moved = size - removed;
  const total = image.size + moved;
  if (!total) throw new Error('A file must keep at least one byte.');
  // the tail of a larger file would have to fit into memory.
  if (moved && image.size - offset - removed > wholeFileBytes) throw new Error('More than 100 MiB would have to move. Choose a place closer to the end of the file.');
  if (size > wholeFileBytes) throw new Error('Write at most 100 MiB at once.');
  const next = image.copy();
  if (moved) {
    next.resize(total);
    for (let at = offset + removed; at < image.size; at += CHUNK) next.write(at + moved, image.slice(at, at + CHUNK));
  }
  // whole repetitions in each step.
  const piece = new Uint8Array(Math.min(size, Math.max(1, Math.floor(CHUNK / pattern.length)) * pattern.length));
  for (let i = 0; i < piece.length; i++) piece[i] = pattern[i % pattern.length];
  for (let done = 0; done < size; done += piece.length) next.write(offset + done, piece.subarray(0, size - done));
  return next;
}

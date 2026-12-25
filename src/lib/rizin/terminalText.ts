/// <reference lib="es2022.intl" />

const encoder = new TextEncoder();
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

// positions count utf-16 units. the caret never stands inside a surrogate pair.
export function scalarBoundary(text: string, cursor: number) {
  let pos = Math.min(Math.max(Math.trunc(cursor) || 0, 0), text.length);
  if (pos && pos < text.length && /[\uDC00-\uDFFF]/.test(text[pos]) && /[\uD800-\uDBFF]/.test(text[pos - 1])) pos--;
  return pos;
}

export function moveCaret(text: string, cursor: number, step: -1 | 1) {
  const at = scalarBoundary(text, cursor);
  if ((step < 0 && at === 0) || (step > 0 && at === text.length)) return at;
  const cluster = segmenter?.segment(text).containing(step < 0 ? at - 1 : at);
  if (cluster) return step < 0 ? cluster.index : cluster.index + cluster.segment.length;
  if (step < 0) return scalarBoundary(text, at - 1);
  return at + ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1);
}

// rizin's line editor holds 4096 bytes with the end mark. longer input gets the list of commands, never a part of the line.
export function completionLine(text: string, cursor: number) {
  if (text.length > 4095 || text.includes('\0')) return null;
  const bytes = encoder.encode(text);
  if (bytes.length > 4095) return null;
  const cursorBytes = encoder.encode(text.slice(0, scalarBoundary(text, cursor))).length;
  const toIndex = (offset: unknown): number | null => {
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > bytes.length) return null;
    if (offset < bytes.length && (bytes[offset] & 0xc0) === 0x80) return null;
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(0, offset)).length;
  };
  return { cursorBytes, toIndex };
}

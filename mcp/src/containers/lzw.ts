import { check, Output, type Chunks, type Input } from './bytes.js';

const broken = 'Its packed data is damaged.';

// what the program compress writes.
export function* unlzw(input: Input): Chunks {
  check(input.byte() === 0x1f && input.byte() === 0x9d, broken);
  const flags = input.byte();
  const longest = flags & 31;
  check(longest >= 9 && longest <= 16, broken);
  const clears = flags > 127;
  const before = new Uint16Array(1 << longest);
  const last = new Uint8Array(1 << longest);
  for (let i = 0; i < 256; i++) last[i] = i;
  const text = new Uint8Array(1 << longest);
  const out = new Output(0);
  let bits = 9;
  let next = clears ? 257 : 256;
  let previous = -1;
  let first = 0;
  // codes come in groups of eight. what is left of a group is skipped when their length changes.
  let group: Uint8Array = new Uint8Array(0);
  let at = 8;
  let count = 0;
  for (;;) {
    if (next > (1 << bits) - 1 && bits < longest) {
      bits++;
      at = 8;
    }
    if (at >= count) {
      if (input.done) break;
      group = input.some(bits);
      count = Math.floor(group.length * 8 / bits);
      at = 0;
      if (!count) break;
    }
    const place = at++ * bits;
    const from = place >> 3;
    const code = ((group[from] | group[from + 1] << 8 | group[from + 2] << 16) >> (place & 7)) & (1 << bits) - 1;
    if (code === 256 && clears) {
      next = 257;
      bits = 9;
      at = 8;
      previous = -1;
      continue;
    }
    check(code < next || code === next && previous >= 0, broken);
    let size = text.length;
    let current = code;
    if (code === next) {
      text[--size] = first;
      current = previous;
    }
    for (; current > 255; current = before[current]) text[--size] = last[current];
    text[--size] = first = current;
    out.append(text.subarray(size));
    if (previous >= 0 && next < 1 << longest) {
      before[next] = previous;
      last[next++] = first;
    }
    previous = code;
    if (out.full) yield* out.take();
  }
  yield* out.take();
}

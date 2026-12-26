// numbers, bytes and texts that programs like least. the same seed gives the same ones.
export function randomFrom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = state + 0x6d2b79f5 | 0;
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
    return (mixed ^ mixed >>> 14) >>> 0;
  };
  const below = limit => Math.floor(next() / 2 ** 32 * limit);
  const chance = share => next() / 2 ** 32 < share;
  const pick = list => list[below(list.length)];
  // small numbers more often than large ones.
  const few = limit => below(1 + below(limit));
  return { next, below, chance, pick, few };
}

export const edges = [0, 1, 2, 3, 4, 7, 8, 15, 16, 31, 32, 63, 64, 100, 127, 128, 255, 256, 511, 512, 1023, 1024, 4095, 4096, 65535, 65536,
  2 ** 24, 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 53 - 1, 2 ** 53, 2 ** 63, 2 ** 64];

export const texts = ['', ' ', '\0', 'a\0b', '\n', 'a\nb', '\r\n', '\t', '\x1b[31m', '\x7f', '-1', '0', '0x', '0x0', '0xffffffffffffffff', '0x10000000000000000',
  '../../etc/passwd', '/', '\\', 'C:\\con', '.', '..', '~', '$HOME', '`ls`', '$(ls)', '%s%n%p', "'", '"', ';', '|', '#', '@', '@@', '>', '<b>', '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>', '&amp;', '{{x}}', '${x}', 'null', 'undefined', 'NaN', '__proto__', 'constructor', 'toString', 'hasOwnProperty',
  '\u202egnp.exe', '\u200b', '\u200e', '\ufeff', '\ufffd', '\ud800', '\udc00a', '\u{1f600}', 'e\u0301', '\u0130', '\u00df', '\u2028', '[', '(', '(a+)+$', '*', '?', '[^', '{', '}',
  'a'.repeat(256), 'a'.repeat(4097), '\u{1f600}'.repeat(300), '9'.repeat(400)];

const bytesOf = text => new TextEncoder().encode(text);

function number(random, bytes, at) {
  const width = Math.min(random.pick([1, 2, 4, 4, 8]), bytes.length - at);
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, width);
  const little = random.chance(0.6);
  const old = width === 1 ? BigInt(view.getUint8(0)) : width === 2 ? BigInt(view.getUint16(0, little)) : width === 4 ? BigInt(view.getUint32(0, little))
    : width === 8 ? view.getBigUint64(0, little) : 0n;
  const value = BigInt.asUintN(64, random.chance(0.4) ? old + BigInt(random.few(40) - 20) : random.chance(0.8) ? BigInt(random.pick(edges)) : BigInt(random.few(bytes.length * 2)));
  if (width === 1) view.setUint8(0, Number(value & 0xffn));
  else if (width === 2) view.setUint16(0, Number(value & 0xffffn), little);
  else if (width === 4) view.setUint32(0, Number(value & 0xffffffffn), little);
  else if (width === 8) view.setBigUint64(0, value, little);
}

const joined = (...parts) => new Uint8Array(Buffer.concat(parts));

// some places of the bytes changed, cut, doubled or taken from another sample.
export function mutate(random, input, others = [input]) {
  let bytes = Uint8Array.from(input);
  for (let left = 1 + random.few(6); left > 0; left--) {
    // most formats tell everything near the start or the end.
    const place = () => {
      const limit = bytes.length + 1;
      const near = Math.min(limit, 512);
      return random.chance(0.4) ? random.below(near) : random.chance(0.3) ? limit - 1 - random.below(near) : random.below(limit);
    };
    const at = Math.min(place(), Math.max(0, bytes.length - 1));
    const size = Math.min(1 + random.few(64), bytes.length - at);
    if (!bytes.length) return Uint8Array.from(random.pick(others));
    switch (random.below(9)) {
      case 0: bytes[at] ^= 1 << random.below(8); break;
      case 1: bytes[at] = random.below(256); break;
      case 2: case 3: number(random, bytes, at); break;
      case 4: bytes = joined(bytes.subarray(0, at), bytes.subarray(at + size)); break;
      case 5: bytes = joined(bytes.subarray(0, at + size), bytes.subarray(at)); break;
      case 6: if (random.chance(0.3)) bytes = bytes.slice(0, at); break;
      case 7: {
        const other = random.pick(others);
        const from = random.below(other.length || 1);
        const part = other.subarray(from, from + size);
        bytes = random.chance(0.5) ? joined(bytes.subarray(0, at), part, bytes.subarray(at + part.length)) : joined(bytes.subarray(0, at), part, bytes.subarray(at));
        break;
      }
      default: bytes = joined(bytes.subarray(0, at), bytesOf(random.pick(texts)).subarray(0, 64), bytes.subarray(at));
    }
  }
  return bytes;
}

const strange = [null, undefined, true, false, -1, 0.5, 1e308, -0, '', 'x', [], {}, [null], { length: 5 }];

// a value of json with some of its parts replaced, removed, doubled or put elsewhere.
export function mutateValue(random, value, share = 0.15) {
  if (random.chance(share)) {
    const kind = random.below(5);
    if (kind === 0) return random.pick(strange);
    if (kind === 1) return random.pick(texts);
    if (kind === 2) return (random.chance(0.3) ? -1 : 1) * random.pick(edges);
    if (kind === 3 && typeof value === 'number') return value + random.few(20) - 10;
    if (kind === 3 && typeof value === 'string') return value.slice(random.below(value.length + 1)) + random.pick(texts);
    return Array.isArray(value) ? [...value, ...value] : [value];
  }
  if (Array.isArray(value)) return value.filter(() => !random.chance(share / 3)).map(item => mutateValue(random, item, share));
  if (!value || typeof value !== 'object') return value;
  const entries = Object.entries(value).filter(() => !random.chance(share / 3)).map(([key, item]) => [key, mutateValue(random, item, share)]);
  if (random.chance(share / 3)) entries.push([random.pick(texts), random.pick(strange)]);
  return Object.fromEntries(entries);
}

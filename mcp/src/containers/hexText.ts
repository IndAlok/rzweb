import { sameBytes, type ByteSource } from '../fileBytes.js';
import { mostRegions } from '../target.js';
import { ToolError } from '../toolError.js';
import { agreed, check, damaged, Growth, grows, Input, isUnpacked, originOf, seek, type Chunks } from './bytes.js';
import { innerName, storedContent, type Format, type Member, type Placement } from './container.js';

type Form = 'ihex' | 'srec' | 'titxt';

// enough to write the same text again.
export interface TextLayout {
  form: Form;
  end: string;
  lower?: boolean;
  items: (
    | string
    // records of the same length that follow each other. the first number is the kind of an s-record or the base of an intel one.
    | [kind: number, address: number, size: number, count: number]
    // a line with data that is written in another way than the rest.
    | [address: number, line: string]
  )[];
}

interface TextMember extends Member {
  place: Placement;
  image: Uint8Array;
}

interface TextRecord {
  kind: number;
  address: number;
  data: Uint8Array;
  // where the digits of the data begin, and how far it is from one byte to the next.
  digits: number;
  step: 2 | 3;
  letters: number;
}

const longest = 4096;
const mostItems = 50_000;

// digit values, with 16 added for a lowercase letter and 32 for an uppercase one.
const digitOf = new Int8Array(256).fill(-1);
for (let i = 0; i < 16; i++) {
  digitOf['0123456789abcdef'.charCodeAt(i)] = i < 10 ? i : i + 16;
  digitOf['0123456789ABCDEF'.charCodeAt(i)] = i < 10 ? i : i + 32;
}
const isBlank = (byte: number) => byte === 32 || byte > 8 && byte < 14;
const latin = (bytes: Uint8Array) => String.fromCharCode(...bytes);
function bytesFrom(text: string) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
const smallDigits = bytesFrom('0123456789abcdef');
const largeDigits = bytesFrom('0123456789ABCDEF');
const record = new Uint8Array(longest);

function decode(form: Form, line: Uint8Array): TextRecord | undefined {
  let start = 0;
  let stop = line.length;
  while (start < stop && isBlank(line[start])) start++;
  while (stop > start && isBlank(line[stop - 1])) stop--;
  const first = line[start];
  if (start === stop || first === 59 || first === 35) return undefined;
  let sum = 0;
  let letters = 0;
  const bytes = (from: number, count: number, step = 2) => {
    let seen = 0;
    for (let i = 0; i < count; i++, from += step) {
      const [high, low] = [digitOf[line[from]], digitOf[line[from + 1]]];
      seen |= high | low;
      sum += record[i] = high << 4 & 240 | low & 15;
    }
    check(seen >= 0, 'It has something else where digits belong.');
    letters = seen >> 4;
    return record.subarray(0, count);
  };

  if (form === 'titxt') {
    const none = { data: bytes(0, 0), digits: stop, step: 3 as const, letters };
    if (first === 0x71 || first === 0x51) return { kind: 2, address: 0, ...none };
    if (first === 0x40) {
      const digits = latin(line.subarray(start + 1, stop));
      check(/^[0-9a-f]{1,8}$/i.test(digits), 'Its address is no number.');
      return { kind: 1, address: parseInt(digits, 16), ...none };
    }
    const count = (stop - start + 1) / 3;
    check(Number.isInteger(count), 'It is no list of bytes.');
    for (let at = start + 2; at < stop; at += 3) check(line[at] === 32, 'It is no list of bytes.');
    return { kind: 0, address: 0, data: bytes(start, count, 3), digits: start, step: 3, letters };
  }

  const intel = form === 'ihex';
  check(first === (intel ? 0x3a : 0x53), 'It is no record.');
  const digits = start + (intel ? 1 : 2);
  const all = bytes(digits, (stop - digits) >> 1);
  const kind = intel ? all[3] : line[start + 1] - 48;
  check(kind >= 0 && kind < 10 && (stop - digits) % 2 === 0, 'It is no record.');
  const width = intel ? 2 : [2, 2, 3, 4, 2, 2, 3, 4, 3, 2][kind];
  const [from, size] = intel ? [4, all[0]] : [1 + width, all[0] - width - 1];
  check(size >= 0 && all.length === from + size + 1, 'It is longer or shorter than it says.');
  check((sum & 255) === (intel ? 0 : 255), 'Its checksum is wrong.');
  let address = 0;
  for (let i = 1; i <= width; i++) address = address * 256 + all[i];
  return { kind, address, data: all.subarray(from, from + size), digits: digits + from * 2, step: 2, letters };
}

const isData = (form: Form, kind: number) => form === 'srec' ? kind > 0 && kind < 4 : kind === 0;

const lineOf = ({ form, end }: TextLayout, kind: number, size: number) =>
  (form === 'titxt' ? size * 3 - 1 : (form === 'ihex' ? 11 : 8 + kind * 2) + size * 2) + end.length;

function encode(layout: TextLayout, kind: number, address: number, size: number, data: Uint8Array) {
  const { form, lower, end } = layout;
  const digits = lower ? smallDigits : largeDigits;
  const tail = bytesFrom(end);
  const text = new Uint8Array(lineOf(layout, kind, size) * (data.length / size));
  let at = 0;
  let sum = 0;
  const put = (byte: number) => {
    sum += byte;
    text[at++] = digits[byte >> 4];
    text[at++] = digits[byte & 15];
  };
  for (let from = 0; from < data.length; from += size) {
    sum = 0;
    if (form === 'ihex') {
      const place = address + from - kind;
      text[at++] = 0x3a;
      [size, place >> 8, place & 255, 0].forEach(put);
    } else if (form === 'srec') {
      text[at++] = 0x53;
      text[at++] = 48 + kind;
      put(size + kind + 2);
      for (let i = kind; i >= 0; i--) put(Math.floor((address + from) / 256 ** i) & 255);
    }
    for (let i = 0; i < size; i++) {
      if (form === 'titxt' && i) text[at++] = 32;
      put(data[from + i]);
    }
    if (form !== 'titxt') put((form === 'ihex' ? -sum : ~sum) & 255);
    text.set(tail, at);
    at += tail.length;
  }
  return text;
}

function* linesOf(source: ByteSource): Generator<Uint8Array | undefined, void, void> {
  let rest: Uint8Array | undefined;
  const input = new Input(source);
  for (;;) {
    for (const _ of seek(source, input.position)) yield undefined;
    if (input.done) break;
    const chunk: Uint8Array = input.bytes;
    input.at = input.end;
    for (let at = 0; at < chunk.length;) {
      const stop = chunk.indexOf(10, at) + 1 || chunk.length;
      let line = chunk.subarray(at, stop);
      if (rest) {
        const joined: Uint8Array = new Uint8Array(rest.length + line.length);
        joined.set(rest);
        joined.set(line, rest.length);
        line = joined;
      }
      check(line.length <= longest, 'It has a line that is too long.');
      rest = undefined;
      if (chunk[stop - 1] === 10) yield line;
      else rest = line.slice();
      at = stop;
    }
    yield undefined;
  }
  if (rest) yield rest;
}

interface Piece {
  address: number;
  from: number;
  size: number;
}

function* readText(source: ByteSource, form: Form, now?: (address: number, size: number) => Uint8Array) {
  const pieces: Piece[] = [];
  let bytes = new Uint8Array(1 << 16);
  let written = 0;
  const items: TextLayout['items'] = [];
  const layout: TextLayout = { form, end: '', items };
  const notes: string[] = [];
  let tail: Uint8Array | undefined;
  let base = 0;
  let segment = false;
  let next = 0;
  let entry: number | undefined;
  let ended = false;
  let number = 0;
  let silent = 0;
  // the text layout is kept while it takes little memory.
  let spare = 2 ** 24;
  const keep = (item: TextLayout['items'][number]) => {
    if (spare > 0 && items.push(item) > mostItems) spare = 0;
    if (spare <= 0) items.length = 0;
  };
  const say = (line: string) => {
    spare -= line.length + 32;
    keep((typeof items[items.length - 1] === 'string' ? items.pop() : '') + line);
  };
  const write = (address: number, data: Uint8Array) => {
    const from = written;
    written += data.length;
    const size = written + pieces.length * 256;
    if (!agreed && grows(size, originOf(source))) throw new Growth(size, originOf(source));
    if (written > bytes.length) {
      const larger = new Uint8Array(bytes.length * 2);
      larger.set(bytes);
      bytes = larger;
    }
    bytes.set(data, from);
    const last = pieces[pieces.length - 1];
    if (last?.address + last?.size === address) last.size += data.length;
    else pieces.push({ address, from, size: data.length });
  };
  for (const line of linesOf(source)) {
    if (!line) {
      yield undefined;
      continue;
    }
    number++;
    check((silent += line.length) <= 1 << 22 || !isUnpacked(source), 'A long part of it has no records.');
    let record: TextRecord | undefined;
    try {
      record = ended ? undefined : decode(form, line);
    } catch (error) {
      throw error instanceof ToolError ? damaged(`Line ${number} can't be read. ${error.message}`) : error;
    }
    if (ended && line.some((byte) => !isBlank(byte)) && !notes.length) notes.push('There is more text behind the last record. It was not read.');
    if (!record || !isData(form, record.kind)) {
      say(latin(line));
      if (!record) continue;
      const { kind, address, data }: TextRecord = record;
      const value = data.reduce((total, byte) => total * 256 + byte, 0);
      if (form === 'titxt') {
        next = address;
        ended = kind === 2;
      } else if (form === 'srec') {
        ended = kind > 6;
        if (ended) entry = address || undefined;
      } else if (kind === 1) ended = true;
      else if (kind === 2 || kind === 4) {
        segment = kind === 2;
        base = value * (segment ? 16 : 65536);
      } else if (kind === 5) entry = value;
      else if (kind === 3) entry = Math.floor(value / 65536) * 16 + value % 65536;
      else throw damaged(`Line ${number} can't be read. Its kind is unknown.`);
      continue;
    }
    const { kind, data, digits, step, letters }: TextRecord = record;
    if (!data.length) {
      say(latin(line));
      continue;
    }
    silent = 0;
    const address = form === 'titxt' ? next : base + record.address;
    next = address + data.length;
    if (next > 2 ** 32 || segment && record.address + data.length > 65536) throw damaged(`Line ${number} goes beyond the last address.`);
    if (!now) write(address, data);

    const stop = digits + data.length * step + (form === 'titxt' ? -1 : 2);
    if (!tail) {
      tail = line.slice(stop);
      layout.end = latin(tail);
    }
    if (letters === 1 || letters === 2) layout.lower ??= letters === 1;
    const usual = digits === (form === 'ihex' ? 9 : form === 'srec' ? 6 + kind * 2 : 0) && !(letters & (layout.lower ? 2 : 1)) &&
      sameBytes(line.subarray(stop), tail) && (!now || sameBytes(data, now(address, data.length)));
    const of = form === 'ihex' ? base : kind;
    const run = items[items.length - 1];
    if (!usual) {
      spare -= line.length + 32;
      keep([address, latin(line)]);
    }
    else if (Array.isArray(run) && run.length === 4 && run[0] === of && run[2] === data.length && run[1] + run[2] * run[3] === address) run[3]++;
    else keep([of, address, data.length, 1]);
  }
  if (!ended) notes.push('The last record is missing, so the file may be cut off.');
  return { pieces, bytes, layout: spare > 0 ? layout : undefined, entry, notes };
}

interface Region {
  offset: number;
  address: number;
  size: number;
}

function regionsOf(spans: { address: number; size: number }[]) {
  const regions: Region[] = [];
  let size = 0;
  let twice = false;
  for (const { address, size: length } of [...spans].sort((a, b) => a.address - b.address)) {
    const last = regions[regions.length - 1];
    const end = last ? last.address + last.size : -1;
    const next = Math.max(end, address + length);
    twice ||= address < end;
    size += next - Math.max(end, address);
    if (address <= end) last.size = next - last.address;
    else regions.push({ offset: size - length, address, size: length });
  }
  const offsetOf = (address: number) => {
    let [low, high] = [0, regions.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (regions[middle].address <= address) low = middle;
      else high = middle - 1;
    }
    return regions[low].offset + address - regions[low].address;
  };
  return { regions, size, twice, offsetOf };
}

function* open(source: ByteSource, form: Form): Generator<undefined, { image: Uint8Array; place: Placement; notes: string[] }, void> {
  let found = yield* readText(source, form);
  check(found.pieces.length, 'It has no records with data.');
  const { regions, size, twice, offsetOf } = regionsOf(found.pieces);
  if (regions.length > mostRegions)
    throw new ToolError('too-large', `It has ${regions.length.toLocaleString('en')} separate pieces. Up to ${mostRegions.toLocaleString('en')} can be opened.`);
  const image = new Uint8Array(size);
  for (const { address, from, size } of found.pieces) image.set(found.bytes.subarray(from, from + size), offsetOf(address));
  if (twice) {
    found = yield* readText(source, form, (address, size) => image.subarray(offsetOf(address), offsetOf(address) + size));
  }
  const text = isLayout(found.layout, size) ? found.layout : undefined;
  if (!text) found.notes.push('Its lines differ too much in how they are written. An edited copy can only be exported as plain bytes.');
  if (twice) found.notes.push('Some addresses are written more than once. The last one counts.');
  const entry = regions.some(({ address, size }) => found.entry! >= address && found.entry! < address + size) ? found.entry : undefined;
  return { image, place: { base: regions[0].address, regions: regions.length > 1 ? regions : undefined, entry, text }, notes: found.notes };
}

function placesOf({ form, items }: TextLayout) {
  return regionsOf(items.flatMap((item) => {
    if (typeof item === 'string') return [];
    const [first, second, size, count] = item;
    return typeof second === 'string' ? [{ address: first, size: decode(form, bytesFrom(second))!.data.length }] : [{ address: second, size: size! * count! }];
  }));
}

interface Bytes {
  size: number;
  slice(from: number, to: number): Uint8Array;
}

export function* writeText(layout: TextLayout, original: Bytes, current: Bytes): Chunks {
  check(original.size === current.size, 'The file has another size than before, so its text form can\'t be written.');
  const { offsetOf } = placesOf(layout);
  const at = (file: Bytes, address: number, size: number) => {
    const offset = offsetOf(address);
    return file.slice(offset, offset + size);
  };
  for (const item of layout.items) {
    if (typeof item === 'string') {
      yield bytesFrom(item);
      continue;
    }
    if (item.length === 2) {
      const [address, line] = item;
      const { data, digits, step } = decode(layout.form, bytesFrom(line))!;
      const [before, now] = [at(original, address, data.length), at(current, address, data.length)];
      yield sameBytes(before, now) ? bytesFrom(line) : patched(layout.form, line, data, now, digits, step);
      continue;
    }
    const [kind, address, size, count] = item;
    for (let i = 0; i < count; i += 4096)
      yield encode(layout, kind, address + i * size, size, at(current, address + i * size, size * Math.min(4096, count - i)));
  }
}

// a layout can come from the project file of somebody else.
export function isLayout(value: any, fileSize: number): value is TextLayout {
  const { form, end, lower, items } = value ?? {};
  const count = (number: unknown, from: number, to: number) => Number.isSafeInteger(number) && Number(number) >= from && Number(number) <= to;
  const plain = (text: unknown) => typeof text === 'string' && !/[^\0-\xff]/.test(text);
  if (!hexText.some(({ id }) => id === form) || !plain(end) || end.length > longest || !['undefined', 'boolean'].includes(typeof lower) || !Array.isArray(items)) return false;
  const fits = (item: any) => {
    if (!Array.isArray(item)) return plain(item);
    if (!count(item[0], 0, 2 ** 32)) return false;
    if (item.length === 2) {
      if (!plain(item[1])) return false;
      const record = decode(form, bytesFrom(item[1]));
      return !!record?.data.length && isData(form, record.kind) && item[0] + record.data.length <= 2 ** 32;
    }
    const [kind, address, size, times] = item;
    const highest = form === 'ihex' ? 65535 : form === 'srec' ? 256 ** (kind + 1) - 1 : 2 ** 32 - 1;
    return item.length === 4 && count(size, 1, form === 'titxt' ? longest : 255) && count(times, 1, 2 ** 32) && (form === 'ihex' || (form === 'srec' ? count(kind, 1, 3) : kind === 0)) &&
      count(address - (form === 'ihex' ? kind : 0) + size * (times - 1), 0, highest) && count(address, form === 'ihex' ? kind : 0, 2 ** 32);
  };
  const length = () => items.reduce((sum: number, item) => sum + (Array.isArray(item) && item.length === 4 ? lineOf(value, item[0], item[2]) * item[3] : 0), 0);
  try {
    return items.every(fits) && !grows(length(), fileSize) && placesOf(value).size === fileSize;
  } catch {
    return false;
  }
}

function patched(form: Form, line: string, before: Uint8Array, now: Uint8Array, digits: number, step: number) {
  const digitsOf = /[a-f]/.test(line) ? smallDigits : largeDigits;
  const text = bytesFrom(line);
  const put = (at: number, value: number) => text.set([digitsOf[value >> 4], digitsOf[value & 15]], at);
  let change = 0;
  now.forEach((byte, i) => {
    change += byte - before[i];
    put(digits + i * step, byte);
  });
  if (form !== 'titxt') {
    const at = digits + now.length * 2;
    put(at, parseInt(line.slice(at, at + 2), 16) - change & 255);
  }
  return text;
}

const format = (form: Form, name: string, endings: string[], mark: RegExp): Format => ({
  id: form,
  name,
  endings,
  wraps: true,
  text: true,
  matches(head) {
    if (!mark.test(latin(head))) return false;
    try {
      const line = head.subarray(0, (head.indexOf(10) + 1 || head.length));
      return !!decode(form, line);
    } catch {
      return false;
    }
  },
  open: (source, { name: file }) => ({
    *members() {
      const { image, place, notes } = yield* open(source, form);
      this.notes = notes;
      const member: TextMember = { name: innerName(file, Object.fromEntries(endings.map((ending) => [ending, '.bin']))), size: image.length, place, image };
      yield member;
    },
    open: ({ image }: TextMember) => ({ ...storedContent({ size: image.length, data: image, read: (at, target) => target.set(image.subarray(at, at + target.length)) }), packed: source.size }),
  }),
});

export const hexText = [
  format('ihex', 'Intel hex', ['.hex', '.ihex', '.ihx', '.ihe', '.h86', '.a43'], /^\s*:[0-9a-f]{10}/i),
  format('srec', 'Motorola S-record', ['.srec', '.s19', '.s28', '.s37', '.mot', '.sre', '.mhx'], /^\s*S[0-9][0-9a-f]{6}/i),
  format('titxt', 'TI-TXT', ['.txt'], /^\s*@[0-9a-f]{1,8}[^\S\n]*\n\s*(?:[0-9a-f]{2}(?: [0-9a-f]{2})*\s*\n|q)/i),
];

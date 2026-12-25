import { Input } from '../../../mcp/src/containers/bytes';
import { crc32 } from '../../../mcp/src/containers/checksums';
import { inflate } from '../../../mcp/src/containers/inflate';
import { FileBytes } from '../../../mcp/src/fileBytes';
import { joinBytes } from '../../../mcp/src/projectBundle';
import { projectLimit } from './projectBundle';

// zip files of any size. the files in them are stored as they are and never held in memory.
export interface ZipEntry {
  name: string;
  data: Blob;
}

const LOCAL = 0x04034b50;
const DIRECTORY = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR = 0x07064b50;
// the older fields hold these when the real number is in a zip64 one.
const MANY = 0xffff;
const HUGE = 0xffffffff;
const UTF8 = 0x800;
const DEFLATE = 8;
const PIECE = 4 * 2 ** 20;

type Field = [bytes: 2 | 4 | 8, value: number];

function record(fields: Field[], ...rest: Uint8Array[]) {
  const size = fields.reduce((sum, [bytes]) => sum + bytes, 0);
  const view = new DataView(new ArrayBuffer(size));
  let at = 0;
  for (const [bytes, value] of fields) {
    if (bytes === 2) view.setUint16(at, value, true);
    else if (bytes === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += bytes;
  }
  return joinBytes([new Uint8Array(view.buffer), ...rest]) as Uint8Array<ArrayBuffer>;
}

// the fields that need more than four bytes, in the order of the format.
function zip64(...values: number[]) {
  const large = values.filter((value) => value >= HUGE);
  return large.length ? record([[2, 1], [2, large.length * 8], ...large.map((value): Field => [8, value])]) : new Uint8Array();
}

export async function writeZip(entries: ZipEntry[], { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}) {
  const files: BlobPart[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  let done = 0;
  for (const { name, data } of entries) {
    let sum = 0;
    for (let at = 0; at < data.size; at += PIECE) {
      signal?.throwIfAborted();
      const bytes = new Uint8Array(await data.slice(at, at + PIECE).arrayBuffer());
      sum = crc32(bytes, sum);
      onProgress?.(done += bytes.length);
    }
    const { size } = data;
    const label = new TextEncoder().encode(name);
    const short = Math.min(size, HUGE);
    // the first day that the format knows.
    const about = (extra: Uint8Array): Field[] => [
      [2, extra.length ? 45 : 20], [2, UTF8], [2, 0], [2, 0], [2, 0x21], [4, sum], [4, short], [4, short], [2, label.length], [2, extra.length],
    ];
    const places = zip64(size, size, offset);
    directory.push(record([[4, DIRECTORY], [2, 45], ...about(places), [2, 0], [2, 0], [2, 0], [4, 0], [4, Math.min(offset, HUGE)]], label, places));
    const sizes = zip64(size, size);
    const head = record([[4, LOCAL], ...about(sizes)], label, sizes);
    files.push(head, data);
    offset += head.length + size;
  }
  const list = joinBytes(directory) as Uint8Array<ArrayBuffer>;
  const count = entries.length;
  const large = count >= MANY || offset >= HUGE;
  return new Blob([
    ...files, list,
    ...(large ? [
      record([[4, END64], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, list.length], [8, offset]]),
      record([[4, LOCATOR], [4, 0], [8, offset + list.length], [4, 1]]),
    ] : []),
    record([[4, END], [2, 0], [2, 0], [2, Math.min(count, MANY)], [2, Math.min(count, MANY)], [4, list.length], [4, Math.min(offset, HUGE)], [2, 0]]),
  ]);
}

const damaged = () => new Error('This ZIP is damaged.');

async function viewOf(file: Blob, start: number, size: number) {
  if (start < 0 || start + size > file.size) throw damaged();
  return new DataView(await file.slice(start, start + size).arrayBuffer());
}

async function unpack(packed: Blob, size: number) {
  if (size > projectLimit) throw new Error('This file was compressed again and is too large to unpack here. Extract the ZIP and open the file itself.');
  const { source } = FileBytes.of(new Uint8Array(await packed.arrayBuffer()));
  const output = new Uint8Array(size);
  let at = 0;
  try {
    for (const chunk of inflate(new Input(source))) {
      output.set(chunk, at);
      at += chunk.length;
      // the page goes on meanwhile.
      if (at % PIECE < chunk.length) await new Promise((resolve) => setTimeout(resolve));
    }
  } catch {
    throw damaged();
  }
  if (at !== size) throw damaged();
  return new Blob([output]);
}

// a function for each file that finds it. a stored one is a part of the zip, nothing of it is read.
export async function readZip(file: Blob) {
  const tail = await viewOf(file, Math.max(0, file.size - 22 - MANY), Math.min(file.size, 22 + MANY));
  let end = tail.byteLength - 22;
  while (end >= 0 && (tail.getUint32(end, true) !== END || end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)) end--;
  if (end < 0) throw damaged();
  let count = tail.getUint16(end + 10, true);
  let size = tail.getUint32(end + 12, true);
  let start = tail.getUint32(end + 16, true);
  if (count === MANY || size === HUGE || start === HUGE) {
    const locator = await viewOf(file, file.size - tail.byteLength + end - 20, 20);
    const last = await viewOf(file, Number(locator.getBigUint64(8, true)), 56);
    if (locator.getUint32(0, true) !== LOCATOR || last.getUint32(0, true) !== END64) throw damaged();
    [count, size, start] = [32, 40, 48].map((at) => Number(last.getBigUint64(at, true)));
  }
  const directory = await viewOf(file, start, size);
  const files = new Map<string, () => Promise<Blob>>();
  for (let at = 0; count; count--) {
    if (at + 46 > size || directory.getUint32(at, true) !== DIRECTORY) throw damaged();
    const method = directory.getUint16(at + 10, true);
    const [name, extra, comment] = [28, 30, 32].map((field) => directory.getUint16(at + field, true));
    const next = at + 46 + name + extra + comment;
    if (next > size) throw damaged();
    const label = new TextDecoder().decode(new Uint8Array(directory.buffer, at + 46, name));
    let wide = 0;
    for (let i = at + 46 + name; i + 4 <= at + 46 + name + extra && !wide; i += 4 + directory.getUint16(i + 2, true))
      if (directory.getUint16(i, true) === 1) wide = i + 4;
    const number = (field: number) => {
      const value = directory.getUint32(at + field, true);
      if (value !== HUGE || !wide) return value;
      wide += 8;
      if (wide > next) throw damaged();
      return Number(directory.getBigUint64(wide - 8, true));
    };
    const [unpacked, packed, place] = [24, 20, 42].map(number);
    files.set(label, async () => {
      const local = await viewOf(file, place, 30);
      const from = place + 30 + local.getUint16(26, true) + local.getUint16(28, true);
      if (local.getUint32(0, true) !== LOCAL || from + packed > file.size) throw damaged();
      const data = file.slice(from, from + packed);
      if (method === DEFLATE) return unpack(data, unpacked);
      if (method || packed !== unpacked) throw new Error('This file was packed in a way that RzWeb does not read. Extract the ZIP and open the file itself.');
      return data;
    });
    at = next;
  }
  return files;
}

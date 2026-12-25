// ranges that a listing shows as data, text or a record.
import { byteArray } from './annotation.js';
import { literal } from './command.js';
import { dropDataBranches, recordMarks } from './functionBlocks.js';
import { addAddress, address64, addressValue, type Address } from './location.js';
import { mappedRange, readableMapping } from './mappedPage.js';
import { list, parseNativeJson } from './nativeJson.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

// rizin's command and the bytes of a character.
const encodings = { utf8: ['Cs8', 1], '8bit': ['Csb', 1], utf16: ['Csw', 2], utf32: ['CsW', 4] } as const;
export type TextEncoding = keyof typeof encodings;

export interface DataMark {
  offset: Address;
  size: number;
  // data, text or format.
  type: 'Cd' | 'Cs' | 'Cf';
  name: string;
  enc?: string;
}

export type MarkEdit =
  | { kind: 'mark-data'; bytes: number }
  // a table of numbers.
  | { kind: 'mark-items'; size: 1 | 2 | 4 | 8; count: number }
  // without bytes the text ends with its first zero.
  | { kind: 'mark-string'; encoding: TextEncoding; bytes?: number }
  // without bytes the record has the size of the format.
  | { kind: 'mark-format'; format: string; bytes?: number }
  // without bytes only the mark that starts here.
  | { kind: 'clear-data'; bytes?: number };

const startOf = (mark: DataMark) => BigInt(address64(mark.offset)!);
const endOf = (mark: DataMark) => startOf(mark) + BigInt(mark.size);

// only the printed lists have the sizes of texts and records.
export function allMarks(run: Run): DataMark[] {
  const texts = [...run('Csl').matchAll(/^(0x[0-9a-f]+) (\S+)\[(\d+)\] "(.*)"$/gm)]
    .map(([, at, enc, size, name]) => ({ offset: addressValue(at)!, type: 'Cs' as const, name, enc, size: Number(size) }));
  return [...list(run, 'Cdlj') as DataMark[], ...texts, ...recordMarks(run)];
}

const overlapping = (marks: DataMark[], at: string, bytes: number) => marks.filter(mark =>
  startOf(mark) < BigInt(at) + BigInt(bytes) && endOf(mark) > BigInt(at));

export const marksInRange = (run: Run, at: string, bytes: number) => overlapping(allMarks(run), at, bytes);

const invalid = (message: string) => new ToolError('invalid-argument', message);
const named = ({ type, name, offset }: DataMark) =>
  (type === 'Cs' ? 'the text "' + name + '"' : type === 'Cf' ? 'the record ' + name : 'data') + ' at ' + address64(offset);

function readBytes(run: Run, at: string, bytes: number) {
  mappedRange(run, at, bytes, 'r');
  const read = run('p8 ' + bytes + ' @ ' + at).match(/[0-9a-f]{2}/g) ?? [];
  if (read.length !== bytes) throw new Error('Rizin did not read these bytes.');
  return Uint8Array.from(read, byte => parseInt(byte, 16));
}

const label = (encoding: TextEncoding) => encoding === '8bit' ? '8-bit' : encoding.replace('utf', 'UTF-');
const bigEndian = (run: Run) => run('e cfg.bigendian').trim() === 'true';

// rizin takes any bytes, or a text that starts later. so the text here is read first.
function textAt(run: Run, at: string, encoding: TextEncoding, given?: number) {
  const unit = encodings[encoding][1];
  if (given !== undefined && unit > 1) throw invalid('UTF-16 and UTF-32 text ends with its first zero. Leave out the number of bytes.');
  const range = readableMapping(at, run);
  if (!range) throw new ToolError('not-found', 'No mapping contains ' + at + '.');
  const readable = Math.min(65536, Number(range.remaining));
  const bytes = readBytes(run, at, given ?? readable - readable % unit);
  let end = 0;
  while (end < bytes.length && bytes.subarray(end, end + unit).some(Boolean)) end += unit;
  if (!end) throw invalid('No text starts at ' + at + '.');
  if (given === undefined && end === bytes.length) throw invalid('No zero ends this text. Enter its number of bytes.');
  const raw = bytes.subarray(0, end);
  const size = given ?? end + unit;
  if (encoding === '8bit') return { size, raw };
  let text;
  try {
    text = decode(raw, encoding, bigEndian(run));
  } catch {
    throw invalid('The bytes at ' + at + ' are no ' + label(encoding) + ' text.');
  }
  if (unit > 1 && [...text].length < 4) throw invalid('Rizin takes ' + label(encoding) + ' text only from four characters on.');
  return { size, raw: new TextEncoder().encode(text) };
}

function decode(bytes: Uint8Array, encoding: 'utf8' | 'utf16' | 'utf32', big: boolean) {
  if (encoding !== 'utf32') return new TextDecoder(encoding === 'utf8' ? encoding : big ? 'utf-16be' : 'utf-16le', { fatal: true, ignoreBOM: true }).decode(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return String.fromCodePoint(...Array.from({ length: bytes.length / 4 }, (_, i) => view.getUint32(i * 4, !big)));
}

// rizin tells the size of a format only when it has a name.
function formatSize(run: Run, format: string) {
  run('pfn rzweb.format ' + literal(format));
  const size = Number(run('pfs rzweb.format'));
  run('pf- rzweb.format');
  return size;
}

interface Plan {
  command: string;
  bytes: number;
  // what the lists should hold afterwards.
  marks: DataMark[];
  // the text of the mark in utf-8, or in its own 8 bits.
  raw?: Uint8Array;
  refusal?: string;
}

function plan(run: Run, at: string, edit: Exclude<MarkEdit, { kind: 'clear-data' }>): Plan {
  const one = (type: DataMark['type'], bytes: number, command: string, more: Partial<DataMark> = {}) =>
    ({ command, bytes, marks: [{ offset: at, size: bytes, type, name: '', ...more }] });
  if (edit.kind === 'mark-data') return one('Cd', edit.bytes, 'Cd ' + edit.bytes);
  if (edit.kind === 'mark-items') {
    const { size, count } = edit;
    if (![1, 2, 4, 8].includes(size)) throw invalid('Choose numbers of 1, 2, 4 or 8 bytes.');
    if (!Number.isInteger(count) || count < 1 || count > 4096) throw invalid('Mark 1 to 4,096 numbers at once.');
    const marks = Array.from({ length: count }, (_, i) => ({ offset: addAddress(at, i * size)!, size, type: 'Cd' as const, name: '' }));
    return { command: 'Cd ' + size + ' ' + count, bytes: size * count, marks };
  }
  if (edit.kind === 'mark-string') {
    const { encoding, bytes } = edit;
    if (!Object.keys(encodings).includes(encoding)) throw invalid('Choose one of the encodings ' + Object.keys(encodings).join(', ') + '.');
    const { size, raw } = textAt(run, at, encoding, bytes);
    const [name, unit] = encodings[encoding];
    if (unit === 1) return { ...one('Cs', size, name + ' ' + size, { enc: encoding }), raw };
    // rizin cuts a wide text whose utf-8 form is longer than this limit.
    return { ...one('Cs', size, name + ' ' + size * 2, { enc: encoding }), raw,
      refusal: 'Rizin does not take this as ' + label(encoding) + ' text. In a raw file, mark a record with the format z('
        + encoding + (bigEndian(run) ? 'be' : 'le') + ') instead.' };
  }
  if (edit.kind !== 'mark-format') throw invalid('Unknown analysis edit.');
  const { format } = edit;
  if (!/^[^\p{Cc}]{1,512}$/u.test(format)) throw invalid('Enter a format of up to 512 characters in one line.');
  let fields: unknown[] = [];
  // rizin fails where it knows no letter of the format.
  try { fields = list(run, 'pfj ' + literal(format) + ' @ ' + at); } catch { /* no field */ }
  if (!fields.length) throw invalid('Rizin reads no field with this format.');
  const bytes = edit.bytes ?? formatSize(run, format);
  if (!bytes) throw invalid('Rizin cannot tell the size of this format. Enter its number of bytes.');
  return one('Cf', bytes, 'Cf ' + bytes + ' ' + literal(format), { name: format });
}

// rizin calls 8-bit text ascii as long as it is, and names the byte order of wide text.
const key = ({ offset, size, type, name, enc = '' }: DataMark) =>
  [address64(offset), size, type, type === 'Cf' ? name : enc.replace('ascii', '8bit').replace(/[lb]e$/, '')].join();

const keys = (marks: DataMark[]) => marks.map(key).join('\n');

const setData = (run: Run, mark: DataMark, size: bigint) => run('Cd ' + size + ' @ ' + address64(mark.offset));

// this takes every mark of the same type around these addresses.
function removeAt(run: Run, marks: DataMark[]) {
  for (const type of ['Cd', 'Cs', 'Cf']) {
    const places = marks.flatMap(mark => mark.type === type ? [address64(mark.offset)] : []);
    for (let i = 0; i < places.length; i += 1000) run(type + '- @@= ' + places.slice(i, i + 1000).join(' '));
  }
}

function clearMarks(run: Run, at: string, bytes = 0) {
  if (bytes) mappedRange(run, at, bytes, 'r');
  const all = allMarks(run);
  const end = BigInt(at) + BigInt(bytes || 1);
  const starts = (mark: DataMark) => startOf(mark) >= BigInt(at) && startOf(mark) < end;
  const gone = all.filter(starts);
  const around = overlapping(all, at, 1).filter(mark => !starts(mark));
  if (!gone.length) {
    throw new ToolError('not-found', (bytes ? 'No mark starts in these bytes' : 'No mark starts at ' + at)
      + (around.length ? '. ' + at + ' is inside of ' + named(around[around.length - 1]) : '') + '.');
  }
  removeAt(run, gone);
  for (const mark of around) {
    if (mark.type === 'Cd') setData(run, mark, BigInt(mark.size));
    if (mark.type === 'Cf') run('Cf ' + mark.size + ' ' + literal(mark.name) + ' @ ' + address64(mark.offset));
  }
  if (keys(allMarks(run)) !== keys(all.filter(mark => !starts(mark)))) throw new Error('Rizin did not remove exactly these marks.');
}

// data ends in front of an address that turned out to be code.
export function endDataAt(run: Run, at: string) {
  const first = BigInt(at);
  const found = marksInRange(run, at, 1).filter(mark => mark.type === 'Cd');
  for (const mark of found) if (startOf(mark) < first) setData(run, mark, first - startOf(mark));
  removeAt(run, found.filter(mark => startOf(mark) === first));
}

// false when the marks are there already.
export function editMarks(run: Run, at: string, edit: MarkEdit) {
  if (edit.kind === 'clear-data') {
    clearMarks(run, at, edit.bytes);
    return true;
  }
  const { command, bytes, marks, raw, refusal } = plan(run, at, edit);
  mappedRange(run, at, bytes, 'r');
  const first = BigInt(at), end = first + BigInt(bytes);
  const found = marksInRange(run, at, bytes);
  const present = new Set(found.map(key));
  if (marks.every(mark => present.has(key(mark)))) return false;
  const inTheWay = found.find(mark => mark.type !== 'Cd' ||
    (startOf(mark) < first ? endOf(mark) < end : startOf(mark) > first && endOf(mark) > end));
  if (inTheWay) throw invalid('This range of ' + bytes + ' bytes overlaps ' + named(inTheWay) + '. Clear that mark first.');
  // a listing shows no mark inside of another one, so data around the new mark ends before it.
  for (const mark of found) if (startOf(mark) < first) setData(run, mark, first - startOf(mark));
  removeAt(run, found.filter(mark => startOf(mark) >= first));
  try {
    run(command + ' @ ' + at);
  } catch (error) {
    throw refusal ? invalid(refusal) : error;
  }
  const kept = !raw || byteArray(atob((parseNativeJson(run('Cs.j @ ' + at)) as DataMark).name)).join() === raw.join();
  if (!kept || keys(marksInRange(run, at, bytes)) !== keys(marks)) throw new Error('Rizin did not retain the mark.');
  dropDataBranches(run, [{ offset: at, size: bytes }]);
  return true;
}

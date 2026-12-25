import { ToolError } from './toolError.js';
import { address64, addressValue, requireAddress, requireMapped, visibleMapping, type Address } from './location.js';
import { decodeInstructionComment, escapedBytes } from './annotation.js';
import { flagsAt } from './flags.js';
import { list, parseNativeJson, reportsAt } from './nativeJson.js';
import { variableLines, type Variable } from './typeLayout.js';

type ReadCommand = (query: string) => string;

function arrayReport(cmd: string, command: ReadCommand) {
  const rows: unknown = parseNativeJson(command(cmd).trim());
  if (!Array.isArray(rows)) throw new Error('Missing native report for ' + cmd);
  return rows;
}

export function readableMapping(input: Address, command: ReadCommand) {
  const address = requireAddress(input);
  const rows = arrayReport('omlj', command);
  const found = visibleMapping(rows, address);
  if (!found) return null;
  if (!found.map.perm.includes('r')) throw new Error('This mapping is not readable.');
  const at = BigInt(address);
  return { ...found, rows, remaining: found.end - at, at, address };
}

export function mappedRange(run: ReadCommand, first: string, bytes: number, permission: 'r' | 'x') {
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > 65536) throw new Error('Use a range of 1 to 65,536 bytes.');
  requireMapped(list(run, 'omlj'), first, bytes, permission);
}

type Range = NonNullable<ReturnType<typeof readableMapping>>;

// where the file behind a map has its last byte. the maps of a cut file go on, rizin reads ff there.
export function storedEnds(command: ReadCommand) {
  const sizes = new Map((arrayReport('olj', command) as { fd: number; size: number }[]).map(({ fd, size }) => [fd, BigInt(size)]));
  return ({ map, end }: Pick<Range, 'map' | 'end'>) => {
    const size = sizes.get(map.fd);
    return size === undefined ? end : less(end, BigInt(map.from) + size - BigInt(map.delta ?? 0));
  };
}

type Op = Record<string, unknown> & { offset: Address; size: number };

const place = (at: bigint) => requireAddress(String(at));
const less = (a: bigint, b: bigint) => a < b ? a : b;

// one line for each address and nothing around it.
const bareLines = '@e:scr.color=0,asm.tabs=0,' + ['offset', 'bytes', 'lines', 'xrefs', 'flags', 'comments', 'functions', 'var']
  .map(name => `asm.${name}=false`).join();
// strings, formats and hidden ranges name their size only in the text.
const printedSize = /^ *(?:\.string .*; len=(\d+)|pf .*# size=(\d+)|\((\d+) bytes hidden\))$/m;

function dataRow(at: bigint, size: number, printed: string): Op {
  let text = printed.trim();
  if (text.length > 1000) text = text.slice(0, 1000) + '…';
  return { offset: addressValue(String(at))!, size, type: 'data', opcode: text, disasm: text };
}

// pdj says nothing else about data and undecodable bytes. long data shows its first 256 bytes.
function describeBare(rows: Op[], command: ReadCommand) {
  const bare = rows.filter(row => !row.bytes || row.opcode === 'invalid');
  if (!bare.length) return;
  const at = bare.map(row => requireAddress(row.offset));
  const bytes = command('p8 @@@= ' + bare.map((row, i) => at[i] + ' ' + Math.min(row.size, 256)).join(' ')).trim().split('\n');
  if (bytes.length !== bare.length) throw new Error('Incomplete mapped byte read.');
  const flags = flagsAt(command, at);
  const [from, to, notes] = ['axfj', 'axtj', 'C.j'].map(report => reportsAt(command, report, at));
  bare.forEach((row, i) => {
    const note = notes[i].find(({ type }) => type === 'CCu')?.name;
    row.bytes = bytes[i];
    if (flags[i].length) row.flags = flags[i].map(flag => flag.name);
    if (typeof note === 'string') row.comment = btoa(escapedBytes(note));
    if (from[i].length) row.xrefs_from = from[i].map(ref => ({ addr: ref.to, type: ref.type }));
    if (to[i].length) row.xrefs_to = to[i].map(ref => ({ addr: ref.from, type: ref.type }));
  });
}

// the typed global variables, read when a listing meets the first gap.
function variables(command: ReadCommand, project?: () => string) {
  let known: Map<bigint, Variable> | undefined;
  return {
    at: (address: bigint) => (known ??= new Map((arrayReport('avglj', command) as Variable[])
      .map(row => [BigInt(requireAddress(row.addr)), row]))).get(address),
    line: variableLines(command, project),
  };
}

// the instructions and the data between two addresses, as records of pdj. pdj itself reads through every mark, so the
// printed listing tells where a row starts and which of them are data.
// it goes on too early behind a variable with padding, so the rows end there.
function listedPart(start: bigint, end: bigint, stored: bigint, count: number, command: ReadCommand, globals: ReturnType<typeof variables>) {
  const lines = arrayReport(`pdJ ${count + 1} @! ${end - start} @ ${place(start)} ${bareLines}`, command)
    .map(({ offset, text }) => ({ at: BigInt(requireAddress(offset)), text: String(text) }))
    // rizin 0.10 goes on behind the block.
    .filter(({ at }) => at < end);
  const marks = reportsAt(command, 'C.j', lines.map(({ at }) => place(at)));
  const rows: Op[] = [];
  let next = start;

  const code = new Map<bigint, Op>();
  // pdj decodes one block, 256 bytes unless told otherwise, and prints nothing when the block leaves its map or the file.
  // so give it one that fits, and never show what it lists behind it.
  const decode = (from: bigint) => {
    const left = count - rows.length;
    const size = less(less(end, stored) - from, BigInt(left * 32));
    for (const row of arrayReport(`pdj ${left} @! ${size} @ ${place(from)}`, command)) {
      const offset = addressValue(row?.offset);
      // rows behind the block.
      if (offset == null && row?.opcode === 'invalid') break;
      // rizin counts one undecodable byte and steps over the whole word.
      if (row?.opcode === 'invalid' && row.bytes) row.size = row.bytes.length / 2;
      if (offset == null || !Number.isSafeInteger(row.size) || row.size <= 0)
        throw new Error('Invalid native instruction range.');
      if (BigInt(offset) < from || BigInt(offset) + BigInt(row.size) > from + size) break;
      code.set(BigInt(offset), row);
    }
  };

  // a typed global variable has no line of its own. its text is in front of the next one.
  let padded = false;
  const addGlobals = (until: bigint) => {
    let printed = '';
    while (next < until && rows.length < count && !padded) {
      const variable = globals.at(next);
      if (!variable?.size) break;
      const line = command(`pD ${variable.size} @ ${place(next)} ${bareLines}`);
      const { size, text } = globals.line(variable, line);
      rows.push(dataRow(next, size, text));
      printed += line;
      padded = size !== variable.size;
      next += BigInt(size);
    }
    return printed;
  };

  for (const [i, { at, text }] of lines.entries()) {
    // a flag inside of an instruction starts a new row.
    next = less(next, at);
    const { length } = addGlobals(at);
    if (rows.length === count || padded) break;
    const marked = printedSize.exec(text)?.slice(1).find(Boolean) ?? marks[i].find(({ type }) => type === 'Cd')?.size;
    const following = lines[i + 1]?.at;
    if (marked) rows.push(dataRow(at, Number(marked), text.slice(length)));
    else if ((following ?? end) > stored) rows.push({ ...dataRow(at, Number((following ?? end) - at), text.slice(length)), type: undefined });
    else {
      if (!code.has(at)) decode(at);
      const op = code.get(at);
      if (!op) break;
      // with some processors the printed listing goes on inside of the word.
      if (op.opcode === 'invalid' && following !== undefined && following < at + BigInt(op.size)) op.size = Number(following - at);
      rows.push(op);
    }
    next = at + BigInt(rows[rows.length - 1].size);
  }
  addGlobals(end);
  return { rows, next, padded };
}

function listedRows(start: bigint, end: bigint, stored: bigint, count: number, command: ReadCommand, project?: () => string) {
  const globals = variables(command, project);
  const rows: Op[] = [];
  let next = start;
  for (let more = true; more && next < end && rows.length < count;) {
    const part = listedPart(next, end, stored, count - rows.length, command, globals);
    rows.push(...part.rows);
    next = part.next;
    more = part.padded;
  }
  describeBare(rows, command);
  return { rows, next };
}

export function mappedInstructions(range: Range, count: number, command: ReadCommand, project?: () => string, byteLimit = 65536) {
  const { at, remaining, address } = range;
  const size = less(remaining, BigInt(byteLimit));
  const { rows, next } = listedRows(at, at + size, storedEnds(command)(range), count, command, project);
  return { instructions: rows, next, report: `pdj ${count} @! ${less(size, BigInt(count * 32))} @ ${address}` };
}

// what a listing shows at each of these addresses: an instruction, or marked data.
export function listedAt(addresses: string[], command: ReadCommand) {
  const maps = arrayReport('omlj', command);
  const storedEnd = storedEnds(command);
  const marks = reportsAt(command, 'C.j', addresses);
  const places = addresses.flatMap((at, i) => {
    const found = visibleMapping(maps, at);
    const data = marks[i].some(({ type }) => type === 'Cd' || type === 'Cs' || type === 'Cf');
    if (!found || !(data || found.map.perm.includes('x'))) return [];
    const left = storedEnd(found) - BigInt(at);
    return left > 0n ? [{ at, data, size: less(left, 256n) }] : [];
  });
  const read = (report: string, data: boolean) => {
    const wanted = places.filter(place => place.data === data);
    return reportsAt(command, report, wanted.map(({ at, size }) => at + ' ' + size), true)
      .map(([row], i): [string, string] => [wanted[i].at, String(row?.disasm ?? row?.opcode ?? row?.text ?? '').trim()]);
  };
  return new Map([...read('pdj 1', false), ...read('pdJ 1 ' + bareLines, true)]);
}

// the listing of a function with the data that was marked inside of it. as in pdf, the next whole instruction follows.
export function withMarkedData(listing: unknown, command: ReadCommand) {
  const ops = (listing as { ops?: Op[] } | null)?.ops;
  if (!Array.isArray(ops)) return listing;
  const at = ops.map(op => requireAddress(op.offset));
  const data = new Map(reportsAt(command, 'C.j', at).flatMap((marks, i) => {
    const range = marks.some(({ type }) => type === 'Cd' || type === 'Cs' || type === 'Cf') && readableMapping(at[i], command);
    const [row] = range ? mappedInstructions(range, 1, command).instructions : [];
    return row?.type === 'data' ? [[BigInt(at[i]), row] as const] : [];
  }));
  if (!data.size) return listing;
  const covered = (offset: bigint) => [...data].some(([start, { size }]) => offset > start && offset < start + BigInt(size));
  return { ...listing as object, ops: ops.filter((_, i) => !covered(BigInt(at[i]))).map(op => data.get(BigInt(op.offset)) ?? op) };
}

// the closest readable address from here on.
function readableFrom(rows: unknown[], at: bigint) {
  const bounds = (rows as { from?: unknown; to?: unknown }[]).flatMap(row => [address64(row?.from), address64(row?.to)]);
  const later = [String(at), ...bounds].map(value => addressValue(value)).filter(value => value != null && BigInt(value) >= at) as Address[];
  later.sort((a, b) => BigInt(a) < BigInt(b) ? -1 : 1);
  const found = later.find(value => visibleMapping(rows, value)?.map.perm.includes('r'));
  return found == null ? null : requireAddress(found);
}

// the readable range that ends at or before this address.
function readableBefore(rows: unknown[], at: bigint) {
  const ends = (rows as { to?: unknown }[]).flatMap(row => address64(row?.to) ?? []).map(BigInt).concat(at);
  ends.sort((a, b) => a < b ? 1 : -1);
  for (const end of ends) {
    if (end > at || end < 1n) continue;
    const found = visibleMapping(rows, String(end - 1n));
    if (found?.map.perm.includes('r')) return { start: found.start, end };
  }
  return null;
}

// the address after so many bytes of this range, or where the next readable range starts.
export function nextReadable({ rows, at, end }: Range, bytes: number) {
  const after = at + BigInt(bytes);
  return after < end ? address64(String(after)) : readableFrom(rows, end);
}

// a page of code that starts at any mapped address, with the addresses of the pages around it.
export function instructionPage(input: Address, count: number, command: ReadCommand, project?: () => string) {
  const range = readableMapping(input, command);
  if (!range) return null;
  const { rows, at } = range;
  const { instructions, next, report } = mappedInstructions(range, count, command, project);
  const before = readableBefore(rows, at);
  // where pdj -count starts. rizin does not stop at the start of a map.
  const [back] = before ? parseNativeJson(command(`/Oj ${count} @ ${place(before.end)}`)) : [];
  return {
    instructions, report,
    previous: before && place(BigInt(requireAddress(back)) > before.start ? BigInt(back) : before.start),
    next: nextReadable(range, instructions.length ? Number(next - at) : 1),
  };
}

const targets = (value: unknown) => Array.isArray(value) ? value.flatMap(ref => {
  const address = addressValue(ref?.addr);
  return address == null ? [] : [{ address: requireAddress(address), type: String(ref.type) }];
}) : [];

const present = (value: unknown) => addressValue(value) == null ? undefined : address64(value);

// one record of a listing. the second target of a call is only its return address.
export function instructionRow(op: Record<string, unknown>) {
  const call = /call/.test(String(op.type));
  return {
    address: requireAddress(op.offset), bytes: String(op.bytes ?? ''), text: String(op.disasm ?? op.opcode ?? ''),
    call: call ? present(op.jump) : undefined, jump: call ? undefined : present(op.jump), fail: call ? undefined : present(op.fail),
    data: op.type === 'data' || undefined,
    comment: typeof op.comment === 'string' ? decodeInstructionComment(op.comment) : undefined,
    references: targets(op.xrefs_from), referenced_by: targets(op.xrefs_to), flags: Array.isArray(op.flags) ? op.flags : [],
    // zero when no function contains it.
    function: op.fcn_last ? present(op.fcn_addr) : undefined,
  };
}

export interface OpenFile { fd: number; uri: string; size: number }

// where the open file holds this address, null for memory that the loader fills. files are the rows of olj.
export function fileOffsetOf({ map, rows, at }: Pick<Range, 'map' | 'rows' | 'at'>, files: OpenFile[], rawTarget = false) {
  // the loader leaves the map of the whole file unnamed. that file has the lowest descriptor.
  const ofFile = rawTarget || map.name.startsWith('fmap.') ||
    (!map.name && map.fd === Math.min(...rows.map((row) => Number(row.fd)))) ||
    // it fills in addresses in a copy of the file, the first one here. the copy of a part has other offsets.
    files.some(({ fd, uri, size }) => fd === map.fd && size === files[0].size && /^vfile:.*\/patched$/.test(uri));
  return map.delta && ofFile ? address64(String(BigInt(map.delta) + at - BigInt(map.from))) : null;
}

export function mappedPage(input: string, command: ReadCommand, rawTarget = false) {
  if (addressValue(input) == null) throw new ToolError('invalid-argument', 'Enter an unsigned 64-bit address.');
  const range = readableMapping(input, command);
  if (!range) throw new ToolError('not-found', 'No mapping contains ' + input + '.');
  const { at, address, map, remaining, rows, start, end } = range;
  const size = remaining < 128n ? Number(remaining) : 128;
  // with these set, px compares two places and has no json.
  const raw = arrayReport('pxj ' + size + ' @e:diff.from=0,diff.to=0 @ ' + address, command);
  if (raw.length !== size || raw.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error('Incomplete mapped byte read.');
  }
  const bytes = Uint8Array.from(raw);
  const instructions: { address: string; bytes: string; text: string; jump: string | null }[] = [];
  if (map.perm.includes('x')) {
    const page = mappedInstructions(range, Math.min(32, size), command, undefined, size);
    for (const op of page.instructions) {
      const offset = requireAddress(op.offset);
      instructions.push({
        address: offset,
        bytes: String(op.bytes ?? ''),
        text: String(op.disasm ?? op.opcode ?? ''),
        jump: addressValue(op.jump) == null ? null : address64(op.jump),
      });
    }
  }
  const before = at - start;
  const following = addressValue(String(end));
  const continues = following != null && visibleMapping(rows, following)?.map.perm.includes('r');
  return {
    address,
    map,
    bytes,
    instructions,
    previous: before ? address64(String(at - (before < 128n ? before : 128n))) : null,
    next: remaining > 128n ? address64(String(at + 128n)) : continues ? address64(following) : null,
    fileOffset: fileOffsetOf(range, arrayReport('olj', command), rawTarget),
  };
}

export type MappedPage = ReturnType<typeof mappedPage>;

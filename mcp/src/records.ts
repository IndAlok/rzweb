import { colorName, decodeComments, decodeMarkedText } from './annotation.js';
import { requireComplete, stripAnsi, type CommandReport } from './command.js';
import { address64, addressValue, compareAddresses, mappingOf, stretchAt, stretchFrom, topmost, visibleSpans, type Address, type Stretch } from './location.js';
import { fileOffsetOf, type OpenFile } from './mappedPage.js';
import { parseNativeJson } from './nativeJson.js';
import { hintParts, sentence } from './operandHints.js';
import { rawAddress, type RawTarget } from './target.js';

export const tables = {
  tj: 'Types', tsj: 'Structures', tuj: 'Unions', tej: 'Enums', ttj: 'Typedefs',
  tfj: 'Function prototypes', avglj: 'Typed addresses', tccj: 'Calling conventions', isj: 'Symbols', iej: 'Entry points',
  ieej: 'Initializers and finalizers', iMj: 'Main address', iAj: 'Architectures',
  iIj: 'Binary properties', ihj: 'Header fields', iTj: 'File hashes', iVj: 'Version information',
  iSSj: 'Segments', iSj: 'Sections', omlj: 'Mapped ranges', irj: 'Relocations',
  ilj: 'Libraries', icj: 'Classes', aclj: 'Recovered classes', iRj: 'Resources', imj: 'Memory regions',
  iwj: 'Try and catch blocks', ixfj: 'Source files', ixj: 'Source lines',
  flj: 'Flags', fslj: 'Flag spaces', CClj: 'Comments', ecHj: 'Highlights', ahlj: 'Analysis hints', Cdlj: 'Data marks',
  Cslj: 'Text marks', Cflj: 'Record marks', yaraMj: 'Rule matches', izzj: 'All strings',
  izj: 'Strings', iEj: 'Exports', iij: 'Imports', axlj: 'All references',
  aslj: 'System calls', arpj: 'Registers', aoda: 'Instruction descriptions',
  Lcj: 'Plugins with commands', Laj: 'Processor plugins', Lij: 'File format plugins', Loj: 'Input and output plugins', Lpj: 'Pseudo syntax plugins',
  Lhj: 'Hash plugins', LCj: 'Cipher and encoding plugins', LDj: 'Demangler plugins',
};
export type Table = keyof typeof tables;

// rizin omits source folders by default, so equal file names look like one.
export const commandOf = (table: Table) => table === 'ixj' ? 'ixj @e:asm.debuginfo.abspath=true' : table;
// symbol and debug lists can be as long as v8's longest string.
const longestText = 2 ** 29 - 24;
const debugLists = /^(?:(?:ixf?j|isj|idpij)\b|flj @F:)/;
export const reportBytes = (command: string, usual?: number) => debugLists.test(command) ? longestText : usual;
// the page's lists are not terminal output, so its limit does not apply.
export const listBytes = (command: string, usual?: number) => /^aflj\b/.test(command) || command.split(/[ @]/)[0] in tables ? longestText : reportBytes(command, usual);

const fromFile = 'Read from the file';
const fromTypes = 'Rizin type database, debug information and your own types';
const setLater = 'Set by Rizin when it opened and analyzed the file, or by you';
const fromBytes = 'Found by Rizin in the bytes of the file';
const fromDebug = 'Debug information in the file';
const fromEngine = 'Built into this engine, the same for every file';

export const isStringTable = (table: Table) => table === 'izzj' || table === 'izj';

// rizin reads these only when it opens a file, so later byte changes are not in them.
export const fromHeaders = (table: Table) => /^i/.test(table) && table !== 'izzj' && table !== 'iTj';

export const tableSources: Record<Table, string> = {
  tj: fromTypes, tsj: fromTypes, tuj: fromTypes, tej: fromTypes, ttj: fromTypes, tfj: fromTypes,
  avglj: 'Debug information in the file, or kept there by you',
  tccj: 'Rizin database for this architecture', isj: fromFile, iej: fromFile, ieej: fromFile,
  iMj: 'Worked out by Rizin from symbols or the code at the entry point', iAj: fromFile,
  iIj: 'Read from the file. Rizin works out the language', ihj: fromFile, iTj: 'Calculated from the bytes of the file', iVj: fromFile,
  iSSj: fromFile, iSj: fromFile, omlj: 'Set up by Rizin when it opened the file',
  irj: 'Read from the file. A Windows program counts base relocations from its start, their address adds the image base to vaddr', ilj: fromFile,
  icj: 'Read from the class records or symbol names of the file',
  aclj: 'Recovered by a full analysis (aaa) from virtual tables and symbols', iRj: fromFile,
  imj: 'Known to Rizin for this file format', iwj: fromFile, ixfj: fromDebug, ixj: fromDebug, flj: setLater, fslj: setLater,
  CClj: 'Written by you or by the analysis', ecHj: 'Set by you for single instructions', ahlj: setLater, Cdlj: setLater, Cslj: setLater, Cflj: setLater, yaraMj: 'The last search with yara rules',
  izzj: fromBytes, izj: fromBytes, iEj: fromFile, iij: fromFile,
  axlj: 'Found by analysis',
  aslj: 'Rizin database for the system and processor of this file', arpj: 'Rizin register profile for this processor',
  aoda: 'Rizin database for this processor',
  Lcj: fromEngine, Laj: fromEngine, Lij: fromEngine, Loj: fromEngine, Lpj: fromEngine, Lhj: fromEngine, LCj: fromEngine, LDj: fromEngine,
};

// rizin gives raw file strings no address, only the offset twice.
export function placeStrings<Row extends object>(rows: Row[], target?: RawTarget): Row[] {
  if (!target) return rows;
  return rows.map(row => ({ ...row, vaddr: 'paddr' in row && typeof row.paddr === 'number' ? rawAddress(target, row.paddr) : null }));
}

export function placeMaps(rows: Record<string, unknown>[], files: OpenFile[], raw: boolean) {
  const maps = rows.map(mappingOf);
  const visible = maps.map(() => 0n);
  for (const { height, start, end } of visibleSpans(rows)) visible[height] += end - start;
  return rows.map((row, i) => {
    const map = maps[i];
    const covered = map && visible[i] < BigInt(map.to) - BigInt(map.from) ? visible[i] ? 'partly' : 'all' : undefined;
    return { ...row, paddr: map && addressValue(fileOffsetOf({ map, rows, at: BigInt(map.from) }, files, raw)), covered };
  });
}

// rizin derives these file offsets from the address, even outside the file.
const derivedOffsets = new Set<Table>(['isj', 'iEj', 'iij', 'iej', 'ieej', 'iMj', 'irj', 'iRj']);

// rizin counts pe base relocations from the image start.
export function placeRelocations<Row>(rows: readonly Row[], base: unknown): Row[] {
  const start = address64(base);
  return rows.map(row => {
    const { type, vaddr } = row as { type?: unknown; vaddr?: Address };
    const at = start && /^IMAGE_REL_BASED_/.test(String(type)) ? address64(vaddr) : null;
    return at ? { ...row, address: '0x' + BigInt.asUintN(64, BigInt(at) + BigInt(start!)).toString(16) } : row;
  });
}

function shownParts(maps: unknown[], raw: boolean) {
  return visibleSpans(maps).map(({ map, start, end }) => {
    // relocations are applied to a copy of the file.
    const copy = map.name.startsWith('vmap.') && map.name !== 'vmap.reloc-targets' && map.delta;
    const offset = copy ? BigInt(copy) + start - BigInt(map.from) : fileOffsetOf({ map, rows: maps as Record<string, unknown>[], at: start }, [], raw);
    return { start, end, offset: offset === null ? null : BigInt(offset) };
  });
}

export function offsetsIn(maps: unknown[], size: number, raw = false) {
  const spans = shownParts(maps, raw);
  return (table: Table, address: Address | null, offset: number) => {
    if (offset >= size) return null;
    if (address === null || table === 'omlj') return offset;
    const at = BigInt(address);
    const span = stretchAt(spans, at);
    if (span?.offset == null) return derivedOffsets.has(table) ? null : offset;
    return span.offset + at - span.start === BigInt(offset) ? offset : null;
  };
}

const namedValues = (report: object) => Object.entries(report).map(([name, value]) => ({ name, value }));

interface Versions {
  versym?: { entries: { idx: number; value: string }[] }[];
  verneed?: { entries: { file_name: string; vernaux: { name: string; version: number }[] }[] }[];
  VS_FIXEDFILEINFO?: object;
  StringTable?: object;
}

export function versionSummary(report: unknown) {
  const { versym = [], verneed = [], VS_FIXEDFILEINFO: fixed, StringTable: strings } = (report ?? {}) as Versions;
  const libraries = verneed.flatMap(({ entries }) => entries);
  const needed = new Set(libraries.flatMap(({ vernaux }) => vernaux.map(({ version }) => version)));
  // rizin names a version only at symbols that carry it. 0 and 1 mean none.
  const carried = versym.flatMap(({ entries }) => entries).map(({ value }) => /^(\d+) \((.*)\)$/.exec(value));
  const defined = carried.flatMap(match => match && Number(match[1]) > 1 && !needed.has(Number(match[1])) ? [match[2]] : []);
  return {
    needed: libraries.map(({ file_name, vernaux }) => ({ library: file_name, versions: vernaux.map(({ name }) => name) })),
    defined: [...new Set(defined)], ...(fixed && { fixed }), ...(strings && { strings }),
  };
}

function versionRows({ versym = [], verneed = [], VS_FIXEDFILEINFO: fixed = {}, StringTable: strings = {} }: Versions) {
  return [
    ...versym.flatMap(({ entries }) => entries.map(entry => ({ name: 'symbol ' + entry.idx, ...entry }))),
    ...verneed.flatMap(({ entries }) => entries).flatMap(({ file_name, vernaux }) => vernaux.map(need => ({ ...need, file_name }))),
    ...namedValues(fixed), ...namedValues(strings),
  ];
}

// format reports fail on raw files, and iMj fails silently without a main.
export function readTable(table: Table, report: CommandReport, target?: RawTarget, files?: OpenFile[]) {
  const none = target ? table[0] === 'i' && table !== 'izzj' : table === 'iMj' && !report.output.trim();
  if (none && report.status === 'error') return [];
  return parseRecords(table, stripAnsi(requireComplete(report)), target, files);
}

interface RegisterProfile {
  alias_info: { role_str: string; reg: string }[];
  reg_info: { name: string; type_str: string; size: number; offset: number }[];
}

// the offset is the bit where a register starts in the profile.
function registerRows({ alias_info: aliases, reg_info: registers }: RegisterProfile) {
  return registers.map(({ name, type_str: type, size, offset }) => {
    const roles = aliases.filter(({ reg }) => reg === name).map(({ role_str: role }) => role);
    return { name, type, size, bit_offset: offset, ...(roles.length && { roles }) };
  });
}

const pluginCommands: Record<string, string> = { dex: 'dex', java: 'java', ghidra: 'pdg', goresym: 'goresym', jsdec: 'pdd', 'rz-retdec': 'pdz', 'rz-svd': 'svd', rz_yara: 'yara' };

function pluginRows(table: Table, rows: Record<string, unknown>[]) {
  return rows.map(({ name, language, desc, ...row }) => ({
    name: name ?? language, ...(desc !== undefined && { description: desc }), ...row,
    ...(table === 'Lcj' && { commands: pluginCommands[String(name)] }),
  }));
}

export function parseRecords(table: Table, output: string, target?: RawTarget, files: OpenFile[] = []): unknown[] {
  const text = output.trim();
  if (table === 'aoda') {
    return text.split('\n').filter(Boolean).map(line => {
      const at = line.indexOf('=');
      if (at < 1) throw new Error('Unexpected table format');
      return { name: line.slice(0, at), description: line.slice(at + 1) };
    });
  }
  if ((table === 'ixj' || table === 'ixfj') && /^No source info available\.?$/.test(text)) return [];
  // `Laj` prints object members between square brackets.
  if (table === 'Laj') {
    const processors = parseNativeJson('{' + text.slice(1, -1) + '}') as Record<string, Record<string, unknown>>;
    return pluginRows(table, Object.entries(processors).map(([name, row]) => ({ name, ...row, bits: String(row.bits).trim() })));
  }
  if (table === 'iVj' && !text) return [];
  const result: unknown = parseNativeJson(text);
  if (Array.isArray(result)) {
    if (table[0] === 'L') return pluginRows(table, result);
    if (table === 'CClj') return decodeComments(result);
    // a cleared hint stays listed without a value.
    if (table === 'ahlj') return result.filter(hint => hintParts(hint).length);
    if (table === 'ecHj') return result.map(row => ({ ...row, color: colorName(row.color) }));
    if (table === 'Cslj') return result.map(row => ({ ...row, name: decodeMarkedText(row.name) }));
    if (table === 'omlj') return placeMaps(result, files, Boolean(target));
    // rizin decodes pf at the file offset as an address, so it shows other bytes' value.
    if (table === 'ihj') return result.map(({ pf: _pf, ...field }) => field);
    return isStringTable(table) ? placeStrings(result, target) : result;
  }
  if (result && typeof result === 'object') {
    if (table === 'iMj' || table === 'iIj') return [result];
    if (table === 'iTj') return namedValues(result);
    if (table === 'iVj') return versionRows(result);
    if (table === 'arpj') return registerRows(result as RegisterProfile);
  }
  throw new Error('Unexpected table format');
}

function exactAddress(n: unknown) {
  const exact = address64(n);
  return exact === '0xffffffffffffffff' ? null : exact;
}

function addressOf(n: unknown) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

const addressField = /addr(?:ess)?$|^(?:offset|from|to|plt|source|handler|filter|sym_va|jump)$/;

// texts and addresses a filter searches. nested object keys are member or case names, others field names.
function contents(value: unknown, texts: string[] = [], addresses: string[] = [], named = false) {
  if (Array.isArray(value)) {
    for (const item of value) contents(item, texts, addresses);
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (named) texts.push(key);
      const at = !named && addressField.test(key) ? exactAddress(item) : null;
      if (at) addresses.push(at);
      else contents(item, texts, addresses, true);
    }
  } else if (typeof value === 'string' || typeof value === 'number') texts.push(String(value));
  return { texts, addresses };
}

function joined(ranges: Stretch[]) {
  const all: Stretch[] = [];
  for (const { start, end } of ranges.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))) {
    const last = all[all.length - 1];
    if (!all.length || start > last.end) all.push({ start, end });
    else if (end > last.end) last.end = end;
  }
  return all;
}

// the address of a file place where another map shows other bytes, or null.
// covered strings get no address from the engine, so the offset decides.
export function coveredIn(maps: unknown[], raw = false) {
  const offsetIn = offsetsIn(maps, Infinity, raw);
  const hidden = (maps as Record<string, unknown>[]).flatMap(row => {
    const map = row.covered ? mappingOf(row) : null;
    const offset = address64(row.paddr);
    return map && offset ? [{ start: BigInt(map.from), end: BigInt(map.to), shift: BigInt(map.from) - BigInt(offset) }] : [];
  });
  const byShift = new Map<bigint, Stretch[]>();
  for (const { shift, ...range } of hidden) {
    const same = byShift.get(shift);
    if (same) same.push(range);
    else byShift.set(shift, [range]);
  }
  for (const [shift, ranges] of byShift) byShift.set(shift, joined(ranges));
  const layers: (Stretch & { shift: bigint | null })[] = hidden.map(({ start, end, shift }) => ({ start: start - shift, end: end - shift, shift })).reverse();
  for (const { start, end, offset } of shownParts(maps, raw)) {
    if (offset === null) continue;
    const shift = start - offset;
    const ranges = byShift.get(shift) ?? [];
    for (let i = stretchFrom(ranges, start); ranges[i]?.start < end; i++) {
      const { start: from, end: to } = ranges[i];
      layers.push({ start: (from > start ? from : start) - shift, end: (to < end ? to : end) - shift, shift: null });
    }
  }
  const offsets = topmost(layers);
  return (address: Address | null, offset: number) => {
    const place = BigInt(offset);
    if (address === null) {
      const shift = stretchAt(offsets, place)?.top.shift;
      return shift == null ? null : '0x' + (place + shift).toString(16);
    }
    const at = BigInt(address);
    return stretchAt(byShift.get(at - place) ?? [], at) && offsetIn('isj', address, offset) === null ? '0x' + at.toString(16) : null;
  };
}

// file names and segments like GNU_STACK are listed at zero but are nowhere.
// a thread local's address is its offset in the thread's block.
export function hasPlace(row: { type?: unknown; size?: unknown; vsize?: unknown }, table: Table) {
  return table === 'isj' || table === 'iEj' ? row.type !== 'FILE' && row.type !== 'TLS' : table !== 'iSSj' || row.size !== 0 || row.vsize !== 0;
}

export function linkImports<Row extends { name?: unknown }>(imports: readonly Row[], relocations: readonly unknown[]) {
  const slots = new Map<unknown, string[]>();
  for (const { name, vaddr } of relocations as { name?: string; vaddr?: unknown }[]) {
    const at = exactAddress(vaddr);
    if (!name || !at) continue;
    const known = slots.get(name);
    if (known) known.push(at);
    else slots.set(name, [at]);
  }
  return imports.map(row => ({ ...row, relocations: slots.get(row.name) ?? [] }));
}

// a map's `to` is only its end, and a symbol at zero is mostly undefined.
function goal(fields: Record<string, unknown>, table: Table) {
  if (table === 'iwj') return fields.handler;
  if (table === 'ahlj') return fields.jump;
  if (table === 'irj') return fields.target_vaddr ?? (fields.sym_va || undefined);
  return table === 'omlj' ? undefined : fields.to;
}

export interface Member {
  kind: 'base' | 'vtable' | 'method' | 'field';
  name: string;
  address: string | null;
  detail: string;
}

const isClass = (table: Table) => table === 'icj' || table === 'aclj';
const kinds: Record<string, string> = { VIRTUAL: 'virtual', V_DESTRUCTOR: 'virtual destructor', DESTRUCTOR: 'destructor', CONSTRUCTOR: 'constructor' };

function basesOf(fields: Record<string, unknown>) {
  const bases = (fields.bases ?? []) as { name: string; offset: number }[];
  return fields.super ? [{ name: String(fields.super), offset: 0 }, ...bases] : bases;
}

export function membersOf(value: unknown, table: Table): Member[] {
  if (!isClass(table)) return [];
  const fields = value as Record<string, unknown>;
  const list = (name: string) => (fields[name] ?? []) as Record<string, unknown>[];
  const member = (kind: Member['kind'], name: unknown, addr: unknown, ...details: unknown[]) =>
    ({ kind, name: String(name), address: exactAddress(addr), detail: details.flat().filter(Boolean).join(', ') });
  const at = (offset: unknown) => 'at +' + address64(offset);
  return [
    ...basesOf(fields).map(({ name, offset }) => member('base', name, null, offset && at(offset))),
    ...list('vtables').map(({ addr, offset }) => member('vtable', 'vtable', addr, offset && at(offset))),
    ...list('methods').map(({ name, addr, type, flags, vtable_offset: slot }) =>
      member('method', name, addr, kinds[String(type)], flags, slot != null && 'vtable ' + at(slot))),
    ...list('fields').map(({ name, type, flags, addr }) => member('field', name, addr, type, flags)),
  ];
}

export function describe(value: unknown, table: Table, offsetIn?: ReturnType<typeof offsetsIn>, coveredAt?: ReturnType<typeof coveredIn>) {
  const fields = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  const source = table === 'ixj' && typeof fields.file === 'string' ? fields.file : null;
  const line = addressOf(fields.line);
  const placed = hasPlace(fields, table);
  // a header field's vaddr is just its file offset.
  const location = !placed || table === 'ihj' ? undefined : table === 'irj' && fields.address ? fields.address : fields.vaddr ?? fields.addr ?? fields.address ?? fields.from ??
    (table === 'iij' ? fields.plt : ['flj', 'yaraMj', 'CClj', 'ecHj', 'Cdlj', 'Cslj', 'Cflj'].includes(table) ? fields.offset : undefined);
  const given = addressValue(location);
  const zeroFill = (table === 'iSj' || table === 'iSSj') && (fields.size === 0 || /nobits/i.test(String(fields.type)));
  const offset = !placed || zeroFill ? null : addressOf(fields.paddr);
  const covered = offset !== null && table !== 'omlj' && coveredAt?.(given, offset) || null;
  const address = covered ? null : given;
  const physical = offset !== null && offsetIn && !covered ? offsetIn(table, address, offset) : offset;
  const target = addressValue(goal(fields, table));
  const name = source ? source + ':' + line : table === 'ahlj' ? sentence(hintParts(fields)) : String((table === 'Cdlj' ? markName(fields)
    : table === 'ecHj' ? fields.color : fields.name) ?? fields.string ?? fields.classname ??
    fields.arch ?? fields.type ?? fields.kind ?? (typeof value === 'string' ? value : tables[table]));
  const bases = isClass(table) ? basesOf(fields).map(({ name }) => name).join(', ') : '';
  const detail = bases ? ': ' + bases : table === 'Cdlj' ? fields.size + ' bytes'
    : fields.forwarder && (table === 'isj' || table === 'iEj') ? 'forwarded to ' + fields.forwarder
    : table === 'arpj' ? [fields.type, fields.size + (fields.size === 1 ? ' bit' : ' bits'), ...(fields.roles as string[] ?? [])].join(', ')
    : String(table === 'aslj' ? fields.num : table === 'aoda' || table[0] === 'L' ? fields.description ?? fields.license : table === 'ihj' ? fields.comment ?? '' : table === 'avglj' || table === 'irj' ? fields.type : table === 'iRj' ? [fields.type, fields.lang].filter(Boolean).join(', ') : table === 'Cslj' ? fields.enc : fields.kind ?? fields.bind ?? fields.perm ??
    fields.ret ?? fields.machine ?? fields.value ?? fields.file_name ?? '');
  const exact = covered ? null : exactAddress(location);
  const destination = exactAddress(goal(fields, table));
  return { value, address, exact, covered, destination, target, physical, source, line, name, detail, placed };
}

export type Described = ReturnType<typeof describe>;

export function searchedIn({ value, name, placed }: Described) {
  const { texts, addresses } = contents(value, [name]);
  return { text: texts.join('\n').toLowerCase(), addresses: placed ? addresses : [] };
}

export const baseOf = (properties: unknown[]) => (properties[0] as { baddr?: unknown } | undefined)?.baddr;

export function rowsOf(read: (table: Table) => unknown[], table: Table, imageSize: number, raw: boolean) {
  const entries = table === 'iij' ? linkImports(read(table) as { name?: unknown }[], read('irj'))
    : table === 'irj' ? placeRelocations(read(table), baseOf(read('iIj'))) : read(table);
  const maps = read('omlj');
  const offsetIn = offsetsIn(maps, imageSize, raw);
  const coveredAt = coveredIn(maps, raw);
  return entries.map(entry => describe(entry, table, offsetIn, coveredAt));
}

export function recordRow({ value, exact, covered, destination, physical }: Described, table: Table) {
  const members = membersOf(value, table);
  return { record: value, address: exact, ...(covered && { covered }), destination, file_offset: physical, ...(members.length && { members }) };
}

const markName = ({ name, size }: Record<string, unknown>) => !name || Number(name) === size ? 'Data' : name;

// loading a language's collation takes 20 ms, so it waits for the first list.
let nameOrder: Intl.Collator | undefined;
export type RecordSort = 'native' | 'name' | 'address' | 'physical';

function matcher(query: string) {
  const term = query.trim().toLowerCase();
  const address = address64(term);
  const partial = term.startsWith('0x');
  return (text: string, addresses: string[]) => text.includes(term) ||
    addresses.some(at => at === address || (partial && at.startsWith(term)));
}

export function selectFunctions<T extends { name: string; original?: string; address: string }>(rows: T[], query = '') {
  const matches = matcher(query);
  return rows.filter(row => matches([row.name, row.original].join('\n').toLowerCase(), [row.address]));
}

export function selectRecords(rows: Described[], query = '', order: RecordSort = 'native') {
  const matches = matcher(query);
  const result = query.trim() ? rows.filter(row => {
    const { text, addresses } = searchedIn(row);
    return matches(text, addresses);
  }) : [...rows];
  if (order === 'name') {
    const { compare } = nameOrder ??= new Intl.Collator('en', { numeric: true });
    result.sort((a, b) => compare(a.name, b.name));
  }
  if (order === 'address') result.sort((a, b) => compareAddresses(a.exact, b.exact));
  if (order === 'physical') result.sort((a, b) => (a.physical ?? Infinity) - (b.physical ?? Infinity));
  return result;
}

const orders: Partial<Record<RecordSort, string>> = { name: 'Name', address: 'Virtual address', physical: 'File offset' };
export const sortedBy = (order: RecordSort) => orders[order] ? { column: orders[order], descending: false } : undefined;

export const recordContent = (rows: Described[]) => ({
  records: rows.map(row => row.value), titles: ['Name', 'Detail', 'Virtual address', 'Destination', 'File offset'],
  cells: rows.map(({ name, detail, exact, destination, physical }) =>
    [name, detail || null, exact, destination, physical === null ? null : '0x' + physical.toString(16)]),
});

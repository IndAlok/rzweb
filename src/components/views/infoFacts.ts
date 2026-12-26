import { placeRelocations, tableSources, versionSummary, type Table } from '@/lib/rizin/records';
import { fileOffset, tableAddress, type Column } from '@/lib/rizin/tableData';
import { formatField, formatSize } from '@/lib/utils/format';
import { rightsOf } from './planLayout';
import type { readElfNotes } from '../../../mcp/src/elfNotes';
import type { RuntimePlugin } from '../../../mcp/src/runtimeManifest';

type Fields = Record<string, unknown>;

export interface InfoFact {
  name: string;
  text: string;
  // the value without its unit, for the clipboard.
  plain?: string;
  // where it leads to.
  address?: string;
  // said after the value.
  note?: string;
  // what the value means for the program.
  meaning?: string;
}

export interface InfoGroup {
  title: string;
  facts: InfoFact[];
}

export interface InfoTable {
  title: string;
  rows: Fields[];
  columns: Column<Fields>[];
  // the same records in the explorer.
  table?: Table;
  note?: string;
}

export interface InfoSheet {
  groups: InfoGroup[];
  entries: InfoTable;
  // the versions are those that the file asks for.
  libraries: { name: string; versions: string[] }[];
  defined: string[];
  // version resources, notes and what this list does not know.
  more: InfoGroup[];
  problem?: string;
  tables: InfoTable[];
}

type Shown = Omit<InfoFact, 'name'> | string;
type Field = [key: string, name: string, show?: (value: unknown) => Shown, meaning?: string];

const asFields = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : null;
const missing = (value: unknown) => value === undefined || value === null || value === '';

const yes = (value: unknown) => value ? 'yes' : 'no';
const on = (value: unknown) => value ? 'on' : 'off';
const kept = (value: unknown) => value ? 'kept' : 'stripped';
export const byteCount = (value: number) => `${value.toLocaleString()} ${value === 1 ? 'byte' : 'bytes'}`;

function bytes(value: unknown): Shown {
  if (typeof value !== 'number') return String(value);
  return { text: byteCount(value), plain: String(value), ...(value >= 1024 && { note: formatSize(value) }) };
}
function address(value: unknown): Shown {
  const at = tableAddress(value);
  return at ? { text: at, address: at } : 'none';
}

const format: Field[] = [
  ['class', 'Class'], ['bintype', 'Type'], ['os', 'System'], ['subsys', 'Subsystem'], ['intrp', 'Interpreter'], ['rpath', 'Library path', value => value === 'NONE' ? 'none' : String(value)],
  ['baddr', 'Base address', address], ['laddr', 'Load address', value => value ? address(value) : '0x0'], ['binsz', 'Binary size', bytes],
  ['va', 'Virtual addresses', yes], ['havecode', 'Contains code', yes], ['overlay', 'Overlay', yes],
  ['hdr.csum', 'Checksum'], ['cmp.csum', 'Checksum, calculated'],
];
const build: Field[] = [
  ['lang', 'Language', value => ({ text: String(value), note: 'worked out by Rizin' })], ['compiler', 'Compiler'], ['compiled', 'Compiled'],
  ['static', 'Linking', value => value ? 'static' : 'dynamic'], ['stripped', 'Symbols', value => kept(!value)],
  ['linenum', 'Line numbers', kept], ['lsyms', 'Local symbols', kept], ['relrocs', 'Relocation info', kept], ['dbg_file', 'Debug file'], ['guid', 'GUID'],
];
const processor: Field[] = [
  ['arch', 'Architecture'], ['cpu', 'CPU'], ['machine', 'Machine'], ['bits', 'Word size', value => ({ text: value + ' bits', plain: String(value) })],
  ['endian', 'Byte order', value => ({ LE: 'little endian', BE: 'big endian' })[String(value)] ?? String(value)],
  ['instructions', 'Instruction length'], ['pcalign', 'Instruction start', value => value === 1 ? 'at any address' : `every ${value} bytes`], ['cc', 'Calling convention'],
];
const relro: Record<string, string> = {
  partial: 'Only some of the tables with library addresses are read-only once the program runs. Those of functions can still be changed.',
  full: 'All library addresses are looked up at the start and are read-only from then on.',
};
const protections: Field[] = [
  ['canary', 'Canary', on, 'A value in front of the return address is checked before a function returns, so that a buffer that overflowed on the stack is noticed.'],
  ['nx', 'NX', on, 'Memory with data in it cannot be executed.'],
  ['pie', 'PIE', on, 'The program runs at any address, so that nobody knows in advance where its code will be.'],
  ['relro', 'RELRO', value => ({ text: relro[String(value)] ? String(value) : 'off', meaning: relro[String(value)] ?? 'The tables with library addresses can be changed while the program runs.' })],
  ['fortify_source', 'Fortify', on, 'Calls such as strcpy were replaced by ones that know the size of the buffer.'],
  ['retguard', 'Retguard', on, 'Each function scrambles its return address and checks it before it returns.'],
];
const hashes: Field[] = [
  ['md5', 'MD5'], ['sha1', 'SHA-1'], ['sha256', 'SHA-256'], ['crc32', 'CRC-32'],
  ['entropy', 'Entropy', value => ({ text: String(value), note: 'bits in a byte' })], ['temperature', 'Temperature'],
];
const opened: Field[] = [
  ['path', 'Path'], ['format', 'Plugin'], ['mode', 'Mode'], ['iorw', 'Open for writing', yes], ['fd', 'File descriptor', String], ['block', 'Block size', bytes],
];

// a name out of the report in words.
export const wordsOf = (key: string) => {
  const words = key.replace(/[_.]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function known(fields: Fields, list: Field[]): InfoFact[] {
  return list.flatMap(([key, name, show = String, meaning]) => {
    const value = fields[key];
    if (missing(value)) return [];
    const shown = show(value);
    return [{ name, ...(meaning && { meaning }), ...(typeof shown === 'string' ? { text: shown } : shown) }];
  });
}

// what no list above knows still shows, with the name that rizin gave it.
function others(fields: Fields, lists: Field[][], bits: number, but: string[] = []): InfoFact[] {
  const named = new Set([...but, ...lists.flat().map(([key]) => key)]);
  return Object.entries(fields).flatMap(([key, value]) => {
    const text = named.has(key) || missing(value) ? '' : formatField(key, value, bits);
    return text ? [{ name: wordsOf(key), text }] : [];
  });
}

type Value = Column<Fields>['value'];
type Titled = [key: string, title: string, kind?: Column<Fields>['kind']];

// a column for each field, those with a title in front.
function columnsOf(rows: Fields[], titles: Titled[], size: number, bits: number, but: string[] = []): Column<Fields>[] {
  const keys = new Set<string>();
  for (const row of rows) for (const key in row) if (!keys.has(key) && !missing(row[key])) keys.add(key);
  const first = titles.filter(([key]) => keys.has(key)).map(([key, title, kind]): Column<Fields> => {
    const value = (row: Fields) => kind === 'file' && size ? fileOffset(row[key], size) : typeof row[key] === 'boolean' ? yes(row[key]) : row[key];
    return { title, kind, value: value as Value };
  });
  const named = new Set([...but, ...titles.map(([key]) => key)]);
  return [...first, ...[...keys].filter(key => !named.has(key)).map((key): Column<Fields> => (
    { title: wordsOf(key), value: row => missing(row[key]) ? null : formatField(key, row[key], bits) }))];
}

const pluginTitles: Titled[] = [['name', 'Name'], ['version', 'Version'], ['license', 'License'], ['commands', 'Command'], ['description', 'What it does'], ['author', 'Author']];
// a linked plugin without a version is named by its commit. decoders and formats are in no list of commands, others has those lists.
export const pluginTable = (rows: unknown[], linked: RuntimePlugin[], others: unknown[] = []): InfoTable => {
  const listed = rows as Fields[];
  const same = (name: string) => (row: Fields) => row.name === name || row.name === 'rz-' + name;
  const plugins = [
    ...linked.map(({ name, commit, license, commands }): Fields => {
      const { version, description, author, commands: first = commands[0] } = listed.find(same(name)) ?? (others as Fields[]).find(same(name)) ?? {};
      return { name, version: version || commit.slice(0, 8), license, commands: first, description, author };
    }),
    ...listed.filter(row => !linked.some(({ name }) => same(name)(row))),
  ];
  return { title: 'Plugins', rows: plugins, columns: columnsOf(plugins, pluginTitles, 0, 64), table: 'Lcj', note: 'Built into this engine. A command with ? behind it lists all of its kind.' };
};

const kinds: Record<string, string> = { program: 'Entry point', init: 'Initializer', fini: 'Finalizer', preinit: 'First initializer', tls: 'Thread callback' };

// what every record repeats is said once.
function repeats(rows: Fields[], key: string, value: unknown) {
  return rows.every(row => missing(row[key]) || row[key] === value) ? [key] : [];
}

function entryTable(root: Fields, bin: Fields, size: number, bits: number): InfoTable {
  const listed = [root.entries, root.initFini].flatMap(list => Array.isArray(list) ? list as Fields[] : []);
  // rizin has the initializers in both lists.
  const rows = [...new Map(listed.map(row => [JSON.stringify(row), row])).values()].map((row): Fields => ({ ...row, type: kinds[String(row.type)] ?? row.type }));
  const main = asFields(root.mainAddress);
  if (tableAddress(main?.vaddr)) rows.push({ type: 'main', ...main });
  return {
    title: 'Entry points', rows, table: 'iej', note: rows.some(({ type }) => type === 'main') ? 'main: ' + tableSources.iMj : undefined,
    columns: columnsOf(rows, [['type', 'Kind'], ['vaddr', 'Address', 'address'], ['paddr', 'File offset', 'file'], ['hvaddr', 'Pointer at', 'address'], ['haddr', 'Pointer offset', 'file']],
      size, bits, [...repeats(rows, 'baddr', bin.baddr), ...repeats(rows, 'laddr', bin.laddr)]),
  };
}

const segmentTitles: Titled[] = [
  ['name', 'Name'], ['perm', 'Permissions'], ['vaddr', 'Address', 'address'], ['vsize', 'Virtual size', 'number'], ['paddr', 'File offset', 'file'], ['size', 'Size', 'number'], ['align', 'Alignment', 'number'],
];
const relocationTitles: Titled[] = [
  ['name', 'Name'], ['type', 'Type'], ['vaddr', 'Address', 'address'], ['paddr', 'File offset', 'file'], ['target_vaddr', 'Destination', 'address'], ['sym_va', 'Symbol address', 'address'], ['is_ifunc', 'Indirect'],
];
const headerTitles: Titled[] = [['name', 'Name'], ['comment', 'Value'], ['paddr', 'File offset', 'file'], ['format', 'Format'], ['parts', 'Parts', 'number']];

// the address of a header field is its file offset once more.
const headerRow = ({ pf, vaddr, ...row }: Fields): Fields => ({
  ...row, ...(vaddr !== row.paddr && { vaddr }), ...(Array.isArray(pf) && pf.length > 1 && { parts: pf.length }),
});

// everything that rizin says about the file itself, in the order of a data sheet.
// the hashes are fields, or words while there are none.
export function infoSheet(info: unknown, fileSize = 0, digests?: Fields | string, fileName?: string): InfoSheet | null {
  const root = asFields(info);
  if (!root) return null;
  const overview = asFields(root.overview) ?? root;
  const core = asFields(overview.core) ?? {};
  const found = asFields(root.binaryInfo) ?? asFields(overview.bin) ?? {};
  const { maxopsz: most, minopsz: least, ...bin } = found;
  const bits = typeof bin.bits === 'number' ? bin.bits : 64;
  const size = fileSize || Number(core.size) || 0;
  if (!missing(least) || !missing(most)) bin.instructions = least === most || missing(least) || missing(most) ? byteCount(Number(most ?? least)) : `${least} to ${byteCount(Number(most))}`;
  if (missing(bin.nx)) bin.nx = bin.NX;

  // the engine keeps a file in a folder of its own, with a part of its hash in front and only plain letters in the name.
  const name = fileName ?? (typeof core.file === 'string' ? core.file.replace(/^\/work\/(?:[0-9a-f]{16}-)?/, '') : undefined);
  const file: InfoFact[] = [
    ...known({ name }, [['name', 'Name']]),
    ...size ? known({ size }, [['size', 'Size', bytes]]) : [],
    ...!missing(core.size) && core.size !== size ? known(core, [['size', 'Size in Rizin', bytes]]) : [],
  ];
  // without a format rizin has only defaults for how the file was built.
  const raw = bin.havecode === false && missing(bin.class) && missing(bin.bintype);
  const checksums = asFields(bin.checksums) ?? asFields(digests) ?? {};
  const groups: InfoGroup[] = [
    { title: 'File', facts: file },
    { title: 'Format', facts: [...raw ? [{ name: 'Class', text: 'none, raw bytes' }] : [], ...known(bin, format), ...others(bin, [format, build, processor, protections], bits, ['checksums', 'NX'])] },
    { title: 'Build', facts: raw ? [] : known(bin, build) },
    { title: 'Processor', facts: known(bin, processor) },
    { title: 'Protections', facts: raw ? [] : known(bin, protections) },
    { title: 'Hashes', facts: typeof digests === 'string' ? [{ name: 'State', text: digests }] : [...known(checksums, hashes), ...others(checksums, [hashes], bits)] },
    { title: 'Opened in Rizin as', facts: [...known({ ...core, path: core.file === name ? undefined : core.file }, opened), ...others(core, [opened], bits, ['file', 'size', 'humansz'])] },
  ];

  const versions = versionSummary(root.versionInfo);
  const names = Array.isArray(root.libraries) ? root.libraries.map(name => typeof name === 'string' ? name : formatField('library', name)) : [];
  const libraries = [...new Set([...names, ...versions.needed.map(({ library }) => library)])].map(name => ({
    name, versions: versions.needed.filter(({ library }) => library === name).flatMap(({ versions }) => versions),
  }));
  const elf = root.notes as ReturnType<typeof readElfNotes> | undefined;
  const taken = ['core', 'bin', 'overview', 'binaryInfo', 'versionInfo', 'notes', 'mainAddress', 'entries', 'initFini', 'libraries', 'segments', 'relocations', 'headerFields',
    // the explorer has a table of the maps, and the files behind them only matter for links.
    'maps', 'files'];
  const rest = Object.entries(root).filter(([key]) => !taken.includes(key));
  const more: InfoGroup[] = [
    ...[['Version strings', versions.strings], ['Fixed version info', versions.fixed]].map(([title, fields]) => ({ title: String(title), facts: others(asFields(fields) ?? {}, [], bits) })),
    { title: 'Notes', facts: (elf?.notes ?? []).map(({ owner, type, size, value }) => (
      { name: [owner, type].filter(Boolean).join(' '), text: value ?? byteCount(size), ...(value && { note: byteCount(size) }) })) },
    ...rest.flatMap(([key, value]) => {
      const fields = asFields(value);
      return fields ? [{ title: wordsOf(key), facts: others(fields, [], bits) }] : [];
    }),
  ];
  const records = (key: string) => Array.isArray(root[key]) ? (root[key] as unknown[]).map(row => asFields(row) ?? { value: row }) : [];
  const segments = records('segments').map((row): Fields => ({ ...row, ...(typeof row.perm === 'string' && { perm: rightsOf(row.perm) }) }));
  const relocations = placeRelocations(records('relocations'), bin.baddr).map(({ address, ...row }): Fields => (
    { ...row, ...(!missing(address) && { vaddr: address }), ...(row.sym_va === 0 && { sym_va: null }) }));
  // a flag that nothing has is said once.
  const plain = relocations.some(row => row.is_ifunc === false) && !relocations.some(row => row.is_ifunc);
  const header = records('headerFields').map(headerRow);
  const tables: InfoTable[] = [
    { title: 'Segments', rows: segments, columns: columnsOf(segments, segmentTitles, size, bits), table: 'iSSj' },
    { title: 'Header fields', rows: header, columns: columnsOf(header, headerTitles, size, bits), table: 'ihj' },
    { title: 'Relocations', rows: relocations, columns: columnsOf(relocations, relocationTitles.filter(([key]) => !plain || key !== 'is_ifunc'), size, bits, ['is_ifunc']), table: 'irj',
      note: plain ? 'None of them is for an indirect function.' : undefined },
    ...rest.filter(([, value]) => Array.isArray(value)).map(([key]) => {
      const rows = records(key);
      return { title: wordsOf(key), rows, columns: columnsOf(rows, [], size, bits) };
    }),
  ];
  const some = (list: InfoGroup[]) => list.filter(({ facts }) => facts.length);
  return {
    groups: some(groups), entries: entryTable(root, bin, size, bits), libraries, defined: versions.defined, more: some(more), problem: elf?.problem,
    tables: tables.filter(({ rows }) => rows.length),
  };
}

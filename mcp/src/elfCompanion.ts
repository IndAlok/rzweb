import { crc32 } from './containers/checksums.js';
import { pdbPath, type DebugIdentity } from './debugMatch.js';
import { hexOf, isElf, notesIn, openElf } from './elfNotes.js';
import { FileBytes } from './fileBytes.js';
import { addressValue } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { debugFile, type ProjectFile } from './projectFiles.js';
import { cleanName } from './names.js';
import { OutputTooLarge } from './command.js';
import { commandOf, parseRecords } from './records.js';
import { ToolError } from './toolError.js';

function aligned(size: number) {
  return Math.ceil(size / 4) * 4;
}

// a program built with split debug information names the files that have its names and types.
function splitNames(file: FileBytes, { offset, end }: { offset: number; end: number }) {
  const names = new Set<string>();
  // the names alone need far less. longer tables belong to complete debug information.
  const strings = file.slice(offset, Math.min(end, offset + 32 * 2 ** 20));
  for (let start = 0, stop; (stop = strings.indexOf(0, start)) >= 0; start = stop + 1) {
    if (stop - start < 256 && strings[stop - 1] === 0x6f && strings[stop - 4] === 0x2e) {
      const name = cleanName(new TextDecoder().decode(strings.subarray(start, stop)));
      if (name.endsWith('.dwo')) names.add(name);
    }
  }
  return [...names];
}

export function readElfDebugIdentity(file: FileBytes) {
  const elf = openElf(file);
  const { bits, endian, machine, u32 } = elf;
  const base = { bits, endian, machine };
  const table = elf.sections();
  if (!table) return { ...base, buildId: null, debugLink: null, hasDebugInfo: false, split: false, strings: null };
  const strings = table.names ? table.rows[table.names].bounds() : null;
  // a name can have any bytes.
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  function readName(at: number, max: number) {
    const text = file.slice(at, Math.min(max, at + 256));
    const length = text.indexOf(0);
    if (length < 0) throw new Error('Invalid ELF section name.');
    return { name: decoder.decode(text.subarray(0, length)), end: at + length };
  }
  let debugLink: { name: string; crc: number } | null = null;
  let buildId: string | null = null;
  let hasDebugInfo = false;
  let split = false;
  let debugStrings: { offset: number; end: number } | null = null;
  for (const row of table.rows.slice(1)) {
    const { kind, nameIndex } = row;
    if (strings && nameIndex >= strings.size) throw new Error('ELF section name exceeds the string table.');
    const name = strings ? readName(strings.offset + nameIndex, strings.end).name : '';
    if (name === '.debug_info' || name === '.zdebug_info') hasDebugInfo = kind !== 8 && row.bounds().size > 0;
    split ||= name === '.debug_info.dwo' || name === '.zdebug_info.dwo';
    if (name === '.debug_str') debugStrings = row.bounds();
    if (name === '.gnu_debuglink') {
      if (debugLink) throw new Error('Multiple GNU debug links were found.');
      const section = row.bounds();
      const definition = readName(section.offset, section.end);
      const crc = section.offset + aligned(definition.end + 1 - section.offset);
      if (/^\.{0,2}$|[/\\\u0000-\u001f]/.test(definition.name) || crc + 4 !== section.end) {
        throw new Error('The GNU debug link is malformed.');
      }
      debugLink = { name: definition.name, crc: u32(crc) };
    }
    if (kind === 7) for (const { owner, type, bytes } of notesIn(file, elf, row)) {
      if (owner !== 'GNU' || type !== 3) continue;
      if (!bytes.length || bytes.length > 64) throw new Error('Invalid GNU build ID length.');
      const found = hexOf(bytes);
      if (buildId && buildId !== found) throw new Error('Conflicting GNU build IDs.');
      buildId = found;
    }
  }
  return { ...base, buildId, debugLink, hasDebugInfo, split, strings: debugStrings };
}

const noSplit = 'Rizin does not read split debug files. Use a file with complete debug information.';

// why a program has lines, but no names and types.
export function splitNote(program: FileBytes) {
  let names: string[] = [];
  try {
    const { strings } = readElfDebugIdentity(program);
    if (strings) names = splitNames(program, strings);
  } catch { /* another format, or a damaged table that is reported where it is read */ }
  if (!names.length) return null;
  const more = names.length - 3;
  return `The names and types of this program are in ${names.slice(0, 3).join(', ')}${more > 0 ? ` and ${more} more` : ''}. ${noSplit}`;
}

export function matchElfCompanion(original: FileBytes, companion: Uint8Array) {
  const binary = readElfDebugIdentity(original);
  const debug = readElfDebugIdentity(FileBytes.of(companion));
  if (binary.bits !== debug.bits || binary.endian !== debug.endian || binary.machine !== debug.machine) {
    throw new Error('The debug file has a different ELF class, byte order or machine.');
  }
  if (debug.split) {
    throw new ToolError('unsupported', noSplit);
  }
  if (!debug.hasDebugInfo) throw new Error('The companion contains no DWARF debug information.');
  if (binary.buildId && debug.buildId && binary.buildId !== debug.buildId) {
    throw new Error('The GNU build ID differs from the original binary.');
  }
  const linked = binary.debugLink && crc32(companion) === binary.debugLink.crc;
  // a complete or compressed file of the same build has the build ID, but not the checksum of the linked file.
  if (!linked && !(binary.buildId && debug.buildId)) {
    throw new Error(binary.debugLink ? 'The GNU debug link checksum does not match.'
      : 'The binary and debug file need a matching GNU debug link or build ID.');
  }
  return { source: linked ? 'GNU debug link' as const : 'GNU build ID' as const,
    expectedName: binary.debugLink?.name ?? null, buildId: debug.buildId };
}

// what was read from a debug file. records without a schema are the first version and do not describe the file.
export interface CompanionRecords {
  schema?: 2;
  role?: 'debug';
  sha256?: string;
  size?: number;
  addedAt?: number;
  reports: { ixfj: unknown[]; ixj: unknown[]; isj: unknown[] };
  fileName: string;
  identity: DebugIdentity;
}

// a project keeps this many of each kind. the others are read from the debug file again.
export const mostKept = 100_000;

const flat = (row: any) => !!row && typeof row === 'object' && Object.values(row).every(value => value === null || typeof value !== 'object')
  && [row.file, row.name].every(value => value == null || typeof value === 'string')
  && [row.addr, row.vaddr].every(value => value == null || /^\d{1,20}$/.test(String(value)));
// these rows also come from project files of others. the source files are only names.
export const soundReports = (reports: any) => (['ixfj', 'ixj', 'isj'] as const).every(name =>
  Array.isArray(reports?.[name]) && reports[name].length <= mostKept && reports[name].every((row: unknown) => name === 'ixfj' && typeof row === 'string' || flat(row)));

export const describeRecords = ({ path, sha256, size, addedAt }: ProjectFile, identity: CompanionRecords['identity'],
  reports: CompanionRecords['reports']): CompanionRecords => ({ schema: 2, role: 'debug', sha256, size, addedAt, reports, fileName: path, identity });

export const keepsRecords = (reports: CompanionRecords['reports']) => Object.values(reports).every(rows => rows.length <= mostKept);

// the records of the debug file that a project lists now. the first version did not list it.
export function currentRecords(records: CompanionRecords | null | undefined, files: ProjectFile[]) {
  const file = debugFile(files);
  return records && (records.schema ? records.sha256 === file?.sha256 : !file) ? records : undefined;
}

// the addresses in a debug file are those of the program at its own base.
export function moveRecords(rows: unknown[], ownBase?: string | null, base?: string | null) {
  const shift = ownBase && base ? BigInt(base) - BigInt(ownBase) : 0n;
  if (!shift) return rows;
  const move = (row: Record<string, unknown>, field: string) =>
    ({ ...row, [field]: addressValue(String(BigInt.asUintN(64, BigInt(row[field] as string) + shift))) });
  // a symbol without a place has the address 0.
  return (rows as Record<string, unknown>[]).map(row => row.addr != null ? move(row, 'addr') : row.vaddr ? move(row, 'vaddr') : row);
}

// a pdb is read beside its program. rizin finds the symbols in it, but no source lines.
function readPdbRecords(run: (command: string) => string, path: string): CompanionRecords['reports'] {
  const parts = parseNativeJson(run('idpij ' + path)) as { gvars?: { address: number; section_name: string; gdata_name: string }[] }[];
  const symbols = parts.flatMap(({ gvars = [] }) => gvars);
  if (!symbols.length) throw new Error('Rizin found no symbols in this PDB file.');
  return { ixfj: [], ixj: [], isj: symbols.map(({ address, section_name, gdata_name }) => ({ name: gdata_name, vaddr: address, section: section_name })) };
}

const noLines = 'Rizin found no usable source lines in the matched debug file.';

// rizin goes on without a section when it cannot get the memory for it.
function unpackedSize(data: Uint8Array) {
  const file = FileBytes.of(data);
  if (!isElf(file.slice(0, 5))) return 0;
  return openElf(file).sections()?.rows.reduce((size, row) => size + (row.kind === 8 ? 0 : row.unpackedSize()), 0) ?? 0;
}

// what to say when a debug file was not read. an error of another engine only has its code and message.
export function debugProblem(error: unknown, data?: Uint8Array) {
  const { message, code } = error as Error & { code?: unknown };
  if (code !== 'too-large' && !(error instanceof OutputTooLarge) && !(data && message === noLines && unpackedSize(data) >= 2 ** 29)) return error;
  return new ToolError('too-large', 'Rizin does not have enough memory here for this debug file. It can use 4 GiB at most. The project is as it was. '
    + 'Rizin installed on a computer can read the file.');
}

export function readDebugRecords(run: (command: string) => string, identity: DebugIdentity): CompanionRecords['reports'] {
  const pdb = pdbPath(identity);
  return pdb ? readPdbRecords(run, pdb) : readDwarfRecords(run);
}

function readDwarfRecords(run: (command: string) => string): CompanionRecords['reports'] {
  const read = (table: 'ixfj' | 'ixj' | 'isj') => parseRecords(table, run(commandOf(table)));
  const actions = { ixfj: read('ixfj'), ixj: read('ixj'), isj: read('isj') };
  if (!actions.ixj.length) throw new Error(noLines);
  return actions;
}

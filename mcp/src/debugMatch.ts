import { cab } from './containers/cab.js';
import { finish, Room, whole } from './containers/container.js';
import { companionByteLimit, matchElfCompanion, readElfDebugIdentity, splitNote } from './elfCompanion.js';
import { hexOf, isElf } from './elfNotes.js';
import { FileBytes } from './fileBytes.js';
import { cleanName } from './names.js';

export interface DebugIdentity {
  source: 'GNU debug link' | 'GNU build ID' | 'PDB GUID and age' | 'Mach-O UUID';
  // the name that the program asks for.
  expectedName: string | null;
  buildId: string | null;
}

// rizin reads a pdb only when it is told to. the name becomes a part of the names in it.
export const pdbPath = ({ source, expectedName }: DebugIdentity) =>
  source === 'PDB GUID and age' ? '/usr/lib/debug/' + (expectedName?.replace(/[^\w.-]/g, '_').replace(/^\.*$/, '') || 'program.pdb') : undefined;

// a program can be too large to hold, so its tables are read in pieces.
function read<T>(file: FileBytes, name: string, parse: (view: (at: number, size: number) => DataView) => T): T {
  try {
    return parse((at, size) => {
      const bytes = file.slice(at, at + size);
      if (bytes.length < size) throw new RangeError();
      return new DataView(bytes.buffer);
    });
  } catch (error) {
    if (error instanceof RangeError) throw new Error(name + ' is damaged or cut off.');
    throw error;
  }
}

const startsWith = (file: FileBytes, ...starts: string[]) => starts.includes(hexOf(file.slice(0, starts[0].length / 2)));
const isWindows = (file: FileBytes) => startsWith(file, '4d5a');
const isApple = (file: FileBytes) => startsWith(file, 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe');

// written like rizin writes it: the guid, then the age.
function guidOf(guid: DataView, age: number) {
  const part = (value: number, digits: number) => value.toString(16).padStart(digits, '0');
  return (part(guid.getUint32(0, true), 8) + part(guid.getUint16(4, true), 4) + part(guid.getUint16(6, true), 4) +
    part(guid.getUint32(8), 8) + part(guid.getUint32(12), 8) + age.toString(16)).toUpperCase();
}

// the pdb that the linker noted in the debug directory of a windows program.
const windowsDebug = (program: FileBytes) => read(program, 'This program', view => {
  const u16 = (at: number) => view(at, 2).getUint16(0, true);
  const u32 = (at: number) => view(at, 4).getUint32(0, true);
  const header = u32(60);
  const optional = header + 24;
  const tables = optional + (u16(optional) === 0x20b ? 112 : 96);
  if (u32(tables - 4) < 7) return null;
  const [address, size] = [u32(tables + 48), u32(tables + 52)];
  const sections = optional + u16(header + 20);
  for (let row = sections; row < sections + 40 * u16(header + 6); row += 40) {
    const start = u32(row + 12);
    if (address < start || address >= start + u32(row + 16)) continue;
    const first = address - start + u32(row + 20);
    for (let entry = first; entry + 28 <= first + Math.min(size, 4096); entry += 28) {
      const at = u32(entry + 24);
      if (u32(entry + 12) !== 2 || u32(at) !== 0x53445352) continue;
      const [path] = new TextDecoder().decode(program.slice(at + 24, at + 284)).split('\0');
      return { id: guidOf(view(at + 4, 16), u32(at + 20)), name: cleanName(path.split(/[\\/]/).pop()!) || null };
    }
  }
  return null;
});

const pdbStart = 'Microsoft C/C++ MSF 7.00\r\n\x1aDS\0\0\0';

// symbol servers can keep a pdb in a cabinet, with the ending .pd_.
function unpackedPdb(data: Uint8Array) {
  const source = FileBytes.of(data);
  if (!cab.matches(data, source)) return data;
  const room = new Room();
  const cabinet = cab.open(source, { hold: content => room.hold(content), unwrap: () => undefined });
  const member = finish((function* () {
    for (const member of cabinet.members()) if (member && /\.pdb$/i.test(member.name)) return member;
  })());
  if (!member) throw new Error('This cabinet holds no PDB file.');
  if (member.closed) throw new Error('The PDB file in this cabinet cannot be read. ' + member.closed);
  return whole(cabinet.open(member).unpack(), companionByteLimit);
}

// a pdb is a file system of its own: numbered streams in blocks, found through a directory.
function pdbId(data: Uint8Array) {
  if (String.fromCharCode(...data.subarray(0, 32)) !== pdbStart) throw new Error('This is not a PDB file, or it is older than format 7.0.');
  return read(FileBytes.of(data), 'This PDB file', view => {
    const u32 = (at: number) => view(at, 4).getUint32(0, true);
    const block = u32(32);
    if (block < 512) throw new RangeError();
    const places = u32(52) * block;
    const word = (i: number) => u32(u32(places + 4 * Math.floor(4 * i / block)) * block + 4 * i % block);
    const streams = word(0);
    const sizeOf = (stream: number) => stream < streams && word(1 + stream) !== 0xffffffff ? word(1 + stream) : 0;
    function startOf(stream: number) {
      let index = 1 + streams;
      for (let i = 0; i < stream; i++) index += Math.ceil(sizeOf(i) / block);
      return word(index) * block;
    }
    // tools that change a pdb later count up the age of the first one, the linker writes the second.
    const info = startOf(1);
    return guidOf(view(info + 12, 16), sizeOf(3) ? u32(startOf(3) + 8) : u32(info + 8));
  });
}

const appleFacts = (file: FileBytes) => read(file, 'This Mach-O file', view => {
  const little = view(3, 1).getUint8(0) === 0xfe;
  const u32 = (at: number) => view(at, 4).getUint32(0, little);
  let uuid: string | null = null;
  let hasDebugInfo = false;
  let at = u32(0) === 0xfeedfacf ? 32 : 28;
  for (let left = Math.min(u32(16), 4096); left; left--, at += Math.max(8, u32(at + 4))) {
    const kind = u32(at);
    if (kind === 0x1b) uuid = hexOf(file.slice(at + 8, at + 24)).toUpperCase().replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
    if (kind === 1 || kind === 0x19) hasDebugInfo ||= new TextDecoder().decode(file.slice(at + 8, at + 24)).startsWith('__DWARF\0');
  }
  return { uuid, hasDebugInfo };
});

// a universal file holds one for each architecture.
function applePart(data: Uint8Array, uuid: string) {
  const file = FileBytes.of(data);
  if (isApple(file)) return appleFacts(file).uuid === uuid ? data : null;
  if (!startsWith(file, 'cafebabe')) throw new Error('Choose the file in Contents/Resources/DWARF of the .dSYM folder.');
  return read(file, 'This file', view => {
    const u32 = (at: number) => view(at, 4).getUint32(0);
    for (let i = 0; i < u32(4); i++) {
      const start = u32(8 + 20 * i + 8);
      const part = data.subarray(start, start + u32(8 + 20 * i + 12));
      if (isApple(FileBytes.of(part)) && appleFacts(FileBytes.of(part)).uuid === uuid) return part;
    }
    return null;
  });
}

// what a program says about its debug file.
export function wantedDebug(program: FileBytes): { id: string | null; name: string | null } {
  if (isWindows(program)) return windowsDebug(program) ?? { id: null, name: null };
  if (isApple(program)) return { id: appleFacts(program).uuid, name: null };
  const { buildId, debugLink } = readElfDebugIdentity(program);
  return { id: buildId, name: debugLink?.name ?? null };
}

// what a program without its debug file says about it.
export function debugNote(program: FileBytes) {
  const split = splitNote(program);
  if (split) return split;
  try {
    const { id, name } = wantedDebug(program);
    return name && `This program asks for its debug file ${name}${id ? ` (${isWindows(program) ? 'GUID and age' : 'build ID'} ${id})` : ''}.`;
  } catch {
    return null;
  }
}

// a file with debug information of any build.
export function mayBeDebugFile(data: Uint8Array) {
  const file = FileBytes.of(data);
  if (startsWith(file, hexOf(new TextEncoder().encode(pdbStart)))) return true;
  try {
    if (cab.matches(data, file)) return !!unpackedPdb(data);
    if (isApple(file)) return appleFacts(file).hasDebugInfo;
    if (!isElf(file.slice(0, 5))) return false;
    const { hasDebugInfo, split } = readElfDebugIdentity(file);
    return hasDebugInfo || split;
  } catch {
    // a damaged one of another program is a file like any other.
    return false;
  }
}

// proves that a debug file is of this very build. data is the part of it for this program.
export function matchDebugFile(program: FileBytes, data: Uint8Array): { identity: DebugIdentity; data: Uint8Array } {
  if (data.length > companionByteLimit) throw new Error('Choose a debug file up to 32 MiB.');
  if (isElf(program.slice(0, 5))) return { identity: matchElfCompanion(program, data), data };
  const windows = isWindows(program);
  if (!windows && !isApple(program)) throw new Error('Debug files belong to ELF, PE and Mach-O programs. This one has another format.');
  const { id, name } = wantedDebug(program);
  if (!id) throw new Error(`This program has no ${windows ? 'PDB GUID' : 'UUID'}, so a debug file cannot be checked against it.`);
  if (windows) {
    const pdb = unpackedPdb(data);
    const found = pdbId(pdb);
    if (found !== id) throw new Error(`This PDB file belongs to another build. The program needs ${name ?? 'the one'} with the GUID and age ${id}, this one has ${found}.`);
    return { identity: { source: 'PDB GUID and age', expectedName: name, buildId: id }, data: pdb };
  }
  const part = applePart(data, id);
  if (!part) throw new Error(`This debug file belongs to another build. The program needs the one with the UUID ${id}.`);
  if (!appleFacts(FileBytes.of(part)).hasDebugInfo) throw new Error('This file contains no DWARF debug information. Choose the file in Contents/Resources/DWARF of the .dSYM folder.');
  return { identity: { source: 'Mach-O UUID', expectedName: null, buildId: id }, data: part };
}

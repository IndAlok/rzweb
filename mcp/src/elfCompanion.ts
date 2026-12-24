import { hexOf, notesIn, openElf } from './elfNotes.js';
import { FileBytes } from './fileBytes.js';
import { parseRecords } from './records.js';
// ELF .gnu_debuglink uses an unsigned CRC32. The link and GNU build ID
// describe the original file layout and are independent of Rizin's current seek.
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});

export const companionByteLimit = 32 * 1024 * 1024;

export function debuglinkChecksum(data: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of data) value = (value >>> 8) ^ crcTable[(value ^ byte) & 0xff];
  return (value ^ 0xffffffff) >>> 0;
}

function aligned(size: number) {
  return Math.ceil(size / 4) * 4;
}

export function readElfDebugIdentity(file: FileBytes) {
  const elf = openElf(file);
  const { bits, endian, machine, u32 } = elf;
  const base = { bits, endian, machine };
  const table = elf.sections();
  if (!table) return { ...base, buildId: null, debugLink: null, hasDebugInfo: false };
  const strings = table.names ? table.rows[table.names].bounds() : null;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  function readName(at: number, max: number) {
    const text = file.slice(at, Math.min(max, at + 256));
    const length = text.indexOf(0);
    if (length < 0) throw new Error('Invalid ELF section name.');
    return { name: decoder.decode(text.subarray(0, length)), end: at + length };
  }
  let debugLink: { name: string; crc: number } | null = null;
  let buildId: string | null = null;
  let hasDebugInfo = false;
  for (const row of table.rows.slice(1)) {
    const { kind, nameIndex } = row;
    if (strings && nameIndex >= strings.size) throw new Error('ELF section name exceeds the string table.');
    const name = strings ? readName(strings.offset + nameIndex, strings.end).name : '';
    if (name === '.debug_info' || name === '.zdebug_info') hasDebugInfo = kind !== 8 && row.bounds().size > 0;
    if (name === '.gnu_debuglink') {
      if (debugLink) throw new Error('Multiple GNU debug links were found.');
      const section = row.bounds();
      const definition = readName(section.offset, section.end);
      const crc = section.offset + aligned(definition.end + 1 - section.offset);
      if (!definition.name || /[/\\\u0000-\u001f]/.test(definition.name) || crc + 4 !== section.end) {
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
  return { ...base, buildId, debugLink, hasDebugInfo };
}

export function matchElfCompanion(original: FileBytes, companion: Uint8Array) {
  if (companion.length > companionByteLimit) throw new Error('Choose a debug file up to 32 MiB.');
  const binary = readElfDebugIdentity(original);
  const debug = readElfDebugIdentity(FileBytes.of(companion));
  if (binary.bits !== debug.bits || binary.endian !== debug.endian || binary.machine !== debug.machine) {
    throw new Error('The debug file has a different ELF class, byte order or machine.');
  }
  if (!debug.hasDebugInfo) throw new Error('The companion contains no DWARF debug information.');
  if (binary.buildId && debug.buildId && binary.buildId !== debug.buildId) {
    throw new Error('The GNU build ID differs from the original binary.');
  }
  const linked = binary.debugLink && debuglinkChecksum(companion) === binary.debugLink.crc;
  // a complete or compressed file of the same build has the build ID, but not the checksum of the linked file.
  if (!linked && !(binary.buildId && debug.buildId)) {
    throw new Error(binary.debugLink ? 'The GNU debug link checksum does not match.'
      : 'The binary and debug file need a matching GNU debug link or build ID.');
  }
  return { source: linked ? 'GNU debug link' as const : 'GNU build ID' as const,
    expectedName: binary.debugLink?.name ?? null, buildId: debug.buildId };
}

export interface CompanionRecords {
  reports: { ixfj: unknown[]; ixj: unknown[]; isj: unknown[] };
  fileName: string;
  identity: ReturnType<typeof matchElfCompanion>;
}

export function readDebugRecords(run: (command: string) => string): CompanionRecords['reports'] {
  const actions = { ixfj: parseRecords('ixfj', run('ixfj')), ixj: parseRecords('ixj', run('ixj')),
    isj: parseRecords('isj', run('isj')) };
  if (!actions.ixj.length) throw new Error('Rizin found no usable source lines in the matched debug file.');
  if (Object.values(actions).some(rows => rows.length > 100000)) {
    throw new Error('The debug record list exceeds 100,000 records.');
  }
  return actions;
}

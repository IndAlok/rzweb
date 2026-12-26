import { signatures } from '../../mcp/src/containers/signatures';
import { fatDirectory, fileHeader, machoArch } from '../../mcp/src/fileHeader';

export const noHeader = 'No recognized header in the first 64 KiB';

export type Mark = 'magic' | 'says';

// signatures, and the bytes behind them that say class, order, kind and processor. for a pe they only say where its header is.
const SIGNATURES: readonly (readonly [string, ...(readonly [number, number][])])[] = [
  ['\x7fELF', [4, 6], [16, 20]],
  ['MZ', [60, 64]],
  ['\xcf\xfa\xed\xfe', [4, 16]],
  ['\xce\xfa\xed\xfe', [4, 16]],
  ['\xfe\xed\xfa\xcf', [4, 16]],
  ['\xfe\xed\xfa\xce', [4, 16]],
  ['\xca\xfe\xba\xbe', [4, 12]],
  ['\xbe\xba\xfe\xca', [4, 12]],
  ['\xca\xfe\xba\xbf', [4, 12]],
  ['\xbf\xba\xfe\xca', [4, 12]],
  ['\0asm', [4, 8]],
  ['dex\n', [4, 8]],
  ['cdex', [4, 8]],
];

// files that only hold others. the whole list with its decoders is loaded when one was picked.
const CONTAINERS: readonly (readonly [magic: string, name: string, at?: number])[] = [
  ['PK\x03\x04', 'Zip'], ['PK\x05\x06', 'Zip'], ['PK\x07\x08PK', 'Zip'], ['7z\xbc\xaf\x27\x1c', '7z'], ['MSCF\0\0\0\0', 'Cabinet'], ['!<arch>\ndebian-binary', 'Debian package'], ['!<arch>\n', 'Static library'],
  ['\xed\xab\xee\xdb', 'RPM package'], ['070701', 'Cpio'], ['070702', 'Cpio'], ['070707', 'Cpio'], ['\xc7\x71', 'Cpio'], ['\x71\xc7', 'Cpio'],
  ['hsqs', 'SquashFS'], ['sqsh', 'SquashFS'], ['shsq', 'SquashFS'], ['qshs', 'SquashFS'], ['\x27\x05\x19\x56', 'U-Boot image'],
  ['ANDROID!', 'Android boot image'], ['VNDRBOOT', 'Android vendor boot image'], ['\x3a\xff\x26\xed', 'Android sparse image'], ['UF2\n', 'UF2 firmware'], ['DfuSe\x01', 'DFU firmware'],
  ['\x1f\x8b\x08', 'Gzip'], ['BZh', 'Bzip2'], ['\xfd7zXZ\0', 'Xz'], ['\x28\xb5\x2f\xfd', 'Zstandard'], ['\x04\x22\x4d\x18', 'LZ4'], ['\x02\x21\x4c\x18', 'LZ4'], ['\x1f\x9d', 'Compress (LZW)'],
  ['CD001', 'ISO 9660 disc image', 0x8001], ['ustar', 'Tar', 257],
];

// firmware written as text.
const TEXTS: readonly (readonly [RegExp, string])[] = [[/^\s*:[\da-f]{10}/i, 'Intel hex'], [/^\s*S\d[\da-f]{6}/i, 'Motorola S-record'], [/^\s*@[\da-f]{1,8}\s*\n\s*[\da-f]{2}\s/i, 'TI-TXT']];

const starts = (bytes: Uint8Array, magic: string, at = 0) => bytes.length >= at + magic.length && Array.from(magic).every((letter, i) => bytes[at + i] === letter.charCodeAt(0));
const containerOf = (bytes: Uint8Array) => CONTAINERS.find(([magic, , at]) => starts(bytes, magic, at)) ?? signatures.find(([magic]) => starts(bytes, magic));

export function marksOf(bytes: Uint8Array): (Mark | undefined)[] {
  const [magic, ...says] = SIGNATURES.find(([text]) => starts(bytes, text)) ?? [containerOf(bytes)?.[0] ?? ''];
  return Array.from(bytes, (_, i) => i < magic.length ? 'magic' : says.some(([from, to]) => i >= from && i < to) ? 'says' : undefined);
}

const ELF_KINDS: Record<number, string> = { 1: 'object file', 2: 'executable', 4: 'core dump' };
const MACHO_KINDS: Record<number, string> = {
  1: 'object file', 2: 'executable', 4: 'core dump', 6: 'shared library', 7: 'dynamic linker', 8: 'bundle', 9: 'library stub', 10: 'debug symbols', 11: 'kernel extension',
};

function elfKind(view: DataView) {
  const wide = view.getUint8(4) === 2, little = view.getUint8(5) === 1;
  const type = view.getUint16(16, little);
  if (type !== 3) return ELF_KINDS[type];
  const [table, size, count] = wide ? [Number(view.getBigUint64(32, little)), view.getUint16(54, little), view.getUint16(56, little)]
    : [view.getUint32(28, little), view.getUint16(42, little), view.getUint16(44, little)];
  // a program that can be loaded anywhere has the type of a library, but names its interpreter.
  for (let i = 0, at = table; i < count && at + 4 <= view.byteLength; i++, at += size) if (view.getUint32(at, little) === 3) return 'executable';
  // some of these are programs without an interpreter.
  return (wide ? view.getBigUint64(24, little) : view.getUint32(24, little)) ? 'shared object' : 'shared library';
}

function peKind(view: DataView) {
  const at = view.getUint32(60, true);
  if (view.getUint16(at + 22, true) & 0x2000) return 'DLL';
  return at + 94 <= view.byteLength && view.getUint16(at + 92, true) === 1 ? 'driver' : 'executable';
}

// what has a mark at its beginning, but none that rizin needs to choose a loader.
function otherWords(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  const fat = fatDirectory(view);
  if (fat) {
    const processors: string[] = [];
    for (let i = 0, at = 8; i < fat.count && at + 8 <= view.byteLength; i++, at += fat.wide ? 32 : 20) processors.push(machoArch(view.getUint32(at, fat.little), view.getUint32(at + 4, fat.little)));
    return ['Universal Mach-O', ...new Set(processors)];
  }
  const start = new Uint8Array(bytes);
  if (starts(start, '\xca\xfe\xba\xbe') && start.length > 9) return ['Java class', `version ${view.getUint16(6)}.${view.getUint16(4)}`];
  const dex = /^c?dex\n?(\d{3})\0/.exec(String.fromCharCode(...start.subarray(0, 9)));
  if (dex) return ['Android DEX', 'version ' + dex[1]];
  if (starts(start, 'MZ') && start.length > 63) return ['DOS program'];
  const text = String.fromCharCode(...start.subarray(0, 64));
  const name = containerOf(start)?.[1] ?? TEXTS.find(([line]) => line.test(text))?.[1];
  return name ? [name] : null;
}

// what the first bytes say, in words: format, processor, class, kind. of a container only its format.
export function headWords(bytes: ArrayBuffer): string[] | null {
  const header = fileHeader(bytes);
  if (!header) return otherWords(bytes);
  const [format] = header;
  const view = new DataView(bytes);
  const kind = format === 'ELF' ? elfKind(view) : format.startsWith('PE') ? peKind(view)
    : format === 'Mach-O' ? MACHO_KINDS[view.getUint32(12, view.getUint8(0) !== 0xfe)] : undefined;
  return [...header.filter(part => !/^(?:little endian|(?:no )?entry|preferred base)/.test(part)), ...(kind ? [kind] : [])];
}

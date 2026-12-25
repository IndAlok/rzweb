import { fileHeader } from '../../mcp/src/fileHeader';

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
  ['\0asm', [4, 8]],
  ['dex\n', [4, 8]],
  ['!<arch>\n'], ['PK\x03\x04'], ['\x1f\x8b'], ['BZh'], ['\xfd7zXZ\0'], ['\x28\xb5\x2f\xfd'], ['7z\xbc\xaf\x27\x1c'],
];

const starts = (bytes: Uint8Array, magic: string) => bytes.length >= magic.length && Array.from(magic).every((letter, i) => bytes[i] === letter.charCodeAt(0));

export function marksOf(bytes: Uint8Array): (Mark | undefined)[] {
  const [magic = '', ...says] = SIGNATURES.find(([text]) => starts(bytes, text)) ?? [];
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

// what the first bytes say, in words: format, processor, class, kind.
export function headWords(bytes: ArrayBuffer): string[] | null {
  const header = fileHeader(bytes);
  if (!header) return null;
  const [format] = header;
  const view = new DataView(bytes);
  const kind = format === 'ELF' ? elfKind(view) : format.startsWith('PE') ? peKind(view)
    : format === 'Mach-O' ? MACHO_KINDS[view.getUint32(12, view.getUint8(0) !== 0xfe)] : undefined;
  return [...header.filter(part => !/^(?:little endian|(?:no )?entry|preferred base)/.test(part)), ...(kind ? [kind] : [])];
}

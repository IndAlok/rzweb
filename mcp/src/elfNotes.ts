import type { FileBytes } from './fileBytes.js';

export const isElf = (data: Uint8Array) => data.length > 4 && data[0] === 0x7f && data[1] === 69 && data[2] === 76 && data[3] === 70;

export const hexOf = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

// the header and tables of an elf file. every position is checked before it is used.
export function openElf(file: FileBytes) {
  const head = file.slice(0, 64);
  if (head.length < 52 || !isElf(head) || ![1, 2].includes(head[4]) || ![1, 2].includes(head[5]) || head[6] !== 1) {
    throw new Error('Choose an ELF file with a supported class and byte order.');
  }
  const wide = head[4] === 2;
  const little = head[5] === 1;
  if (head.length < (wide ? 64 : 52)) throw new Error('The ELF header is incomplete.');
  const field = (at: number, size: number) => new DataView(file.slice(at, at + size).buffer);
  const u16 = (at: number) => field(at, 2).getUint16(0, little);
  const u32 = (at: number) => field(at, 4).getUint32(0, little);
  const word = (at: number) => wide ? field(at, 8).getBigUint64(0, little) : BigInt(u32(at));
  function position(at: number) {
    const value = word(at);
    if (value > BigInt(file.size)) throw new Error('ELF section position exceeds file length.');
    return Number(value);
  }
  function bounds(offsetAt: number, sizeAt: number) {
    const offset = position(offsetAt);
    const size = position(sizeAt);
    if (size > file.size - offset) throw new Error('An ELF section extends past the file.');
    return { offset, size, end: offset + size };
  }
  return {
    bits: wide ? 64 : 32, endian: little ? 'little' : 'big', machine: u16(18), u32,
    sections() {
      const table = position(wide ? 40 : 32);
      if (!table) return null;
      const entrySize = u16(wide ? 58 : 46);
      if (entrySize < (wide ? 64 : 40) || table + entrySize > file.size) throw new Error('Invalid ELF section entry size.');
      const count = u16(wide ? 60 : 48) || position(table + (wide ? 32 : 20));
      const namesIndex = u16(wide ? 62 : 50);
      const names = namesIndex === 0xffff ? u32(table + (wide ? 40 : 24)) : namesIndex;
      if (!count || count > 65536 || names >= count || count * entrySize > file.size - table) {
        throw new Error('Invalid ELF section table.');
      }
      return { names, rows: Array.from({ length: count }, (_, i) => {
        const row = table + i * entrySize;
        const place = () => bounds(row + (wide ? 24 : 16), row + (wide ? 32 : 20));
        return { nameIndex: u32(row), kind: u32(row + 4), wideAlign: word(row + (wide ? 48 : 32)) === 8n, bounds: place,
          unpackedSize: () => Number(word(row + 8) & 0x800n ? word(place().offset + (wide ? 8 : 4)) : place().size) };
      }) };
    },
    segments() {
      const table = position(wide ? 32 : 28);
      const entrySize = u16(wide ? 54 : 42);
      const count = table ? u16(wide ? 56 : 44) : 0;
      if (count && (entrySize < (wide ? 56 : 32) || count * entrySize > file.size - table)) throw new Error('Invalid ELF segment table.');
      return Array.from({ length: count }, (_, i) => {
        const row = table + i * entrySize;
        return { kind: u32(row), wideAlign: word(row + (wide ? 48 : 28)) === 8n,
          bounds: () => bounds(row + (wide ? 8 : 4), row + (wide ? 32 : 16)) };
      });
    },
  };
}

type Elf = ReturnType<typeof openElf>;
type NotePart = ReturnType<Elf['segments']>[number];

// gives the notes in front of a damaged one before it fails.
export function* notesIn(file: FileBytes, { u32 }: Elf, part: Pick<NotePart, 'bounds' | 'wideAlign'>) {
  const { offset, size, end } = part.bounds();
  if (size > 1024 * 1024) throw new Error('ELF note section exceeds 1 MiB.');
  const align = part.wideAlign ? 8 : 4;
  const padded = (at: number) => offset + Math.ceil((at - offset) / align) * align;
  for (let at = offset; at + 12 <= end;) {
    const start = padded(at + 12 + u32(at));
    const next = start + u32(at + 4);
    if (next > end) throw new Error('The note at 0x' + at.toString(16) + ' is cut off.');
    const [owner] = new TextDecoder().decode(file.slice(at + 12, at + 12 + u32(at))).split('\0');
    yield { owner, type: u32(at + 8), bytes: file.slice(start, next), at: start };
    at = padded(next);
  }
}

const types: Record<string, Record<number, string>> = {
  GNU: { 1: 'ABI tag', 2: 'Hardware capabilities', 3: 'Build ID', 4: 'Gold version', 5: 'Properties' },
  Go: { 4: 'Build ID' }, FDO: { 0xcafe1a7e: 'Package' },
};
const systems = ['Linux', 'Hurd', 'Solaris', 'FreeBSD', 'NetBSD'];

export interface ElfNote { owner: string; type: string; size: number; value?: string }

const noteLimit = 1000;

function noteText(bytes: Uint8Array) {
  if (bytes.length > 4096) return undefined;
  const text = new TextDecoder().decode(bytes).replace(/\0+$/, '');
  return /[\p{Cc}\ufffd]/u.test(text) ? undefined : text || undefined;
}

// the notes of compilers, linkers and distributions. rizin has no command for them.
export function readElfNotes(file: FileBytes): { notes: ElfNote[]; problem?: string } | null {
  if (!isElf(file.slice(0, 5))) return null;
  const notes: ElfNote[] = [];
  try {
    const elf = openElf(file);
    const sections = elf.sections()?.rows.filter(({ kind }) => kind === 7) ?? [];
    for (const part of sections.length ? sections : elf.segments().filter(({ kind }) => kind === 4)) {
      for (const { owner, type, bytes, at } of notesIn(file, elf, part)) {
        if (notes.length === noteLimit) throw new Error('Only the first 1,000 notes are listed.');
        const gnu = owner === 'GNU' ? type : 0;
        const value = gnu === 3 ? hexOf(bytes) : gnu === 1 && bytes.length >= 16
          ? (systems[elf.u32(at)] ?? 'System ' + elf.u32(at)) + ' ' + [4, 8, 12].map(i => elf.u32(at + i)).join('.') : noteText(bytes);
        notes.push({ owner, type: types[owner]?.[type] ?? '0x' + type.toString(16), size: bytes.length, ...(value && { value }) });
      }
    }
    return { notes };
  } catch (error) {
    return { notes, problem: error instanceof Error ? error.message : String(error) };
  }
}

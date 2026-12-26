import type { ByteSource } from '../fileBytes.js';
import { fileHeader, machoArch } from '../fileHeader.js';
import { arMembers, isAr, type ArEntry } from './ar.js';
import { bytesOf, check, part, viewOf } from './bytes.js';
import { storedContent, type Format } from './container.js';

const broken = 'The directory of this universal file is damaged.';

function directory(head: Uint8Array) {
  if (head.length < 8) return undefined;
  const view = viewOf(head);
  const magic = view.getUint32(0);
  if (![0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(magic)) return undefined;
  const little = magic === 0xbebafeca || magic === 0xbfbafeca;
  const wide = view.getUint32(0, little) === 0xcafebabf;
  const count = view.getUint32(4, little);
  // java class files share the first four bytes, and none has a version below 45.
  if (!count || count > 4096 || magic === 0xcafebabe && count >= 45) return undefined;
  return { little, wide, count };
}

function* slices(source: ByteSource): Generator<ArEntry | undefined, void, void> {
  const { little, wide, count } = directory(bytesOf(source, 0, 8))!;
  const step = wide ? 32 : 20;
  const end = 8 + count * step;
  const view = viewOf(bytesOf(source, 8, count * step));
  const places: ArEntry[] = [];
  for (let i = 0; i < count; i++) {
    const at = i * step;
    const long = (at: number) => Number(view.getBigUint64(at, little));
    const type = view.getUint32(at, little);
    const offset = wide ? long(at + 8) : view.getUint32(at + 8, little);
    const size = wide ? long(at + 16) : view.getUint32(at + 12, little);
    check(offset >= end && size >= 8 && offset + size <= source.size, broken);
    const slice = part(source, offset, size);
    const head = bytesOf(slice, 0, Math.min(64, size)).slice();
    const name = machoArch(type, view.getUint32(at + 4, little));
    places.push({ name, offset, size });
    if (isAr(head)) {
      for (const member of arMembers(slice)) yield member && { ...member, name: name + ' · ' + member.name, offset: offset + member.offset };
      continue;
    }
    const info = fileHeader(head.buffer);
    check(info?.[0] === 'Mach-O' && viewOf(head).getUint32(4, info[3] === 'little endian') === type, broken);
    yield { name, offset, size };
  }
  places.sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < places.length; i++) check(places[i - 1].offset + places[i - 1].size <= places[i].offset, broken);
}

export const fat: Format = {
  id: 'macho',
  name: 'Universal Mach-O',
  endings: ['.dylib'],
  matches: (head) => !!directory(head),
  open: (source) => ({ members: () => slices(source), open: ({ offset, size }: ArEntry) => storedContent(part(source, offset, size)) }),
};

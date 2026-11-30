import type { ByteSource } from '../fileBytes.js';
import { fatDirectory, fileHeader, machoArch } from '../fileHeader.js';
import { arMembers, isAr, type ArEntry } from './ar.js';
import { bytesOf, check, part, seek, viewOf, wholeSize } from './bytes.js';
import { storedContent, type Format } from './container.js';

const broken = 'The directory of this universal file is damaged.';

function* slices(source: ByteSource): Generator<ArEntry | undefined, void, void> {
  const { little, wide, count } = fatDirectory(viewOf(bytesOf(source, 0, 8)))!;
  const step = wide ? 32 : 20;
  const end = 8 + count * step;
  const view = viewOf(bytesOf(source, 8, count * step));
  const all = yield* wholeSize(source);
  const places: ArEntry[] = [];
  const libraries: ArEntry[] = [];
  for (let i = 0; i < count; i++) {
    yield;
    const at = i * step;
    const long = (at: number) => Number(view.getBigUint64(at, little));
    const type = view.getUint32(at, little);
    const offset = wide ? long(at + 8) : view.getUint32(at + 8, little);
    const size = wide ? long(at + 16) : view.getUint32(at + 12, little);
    check(offset >= end && size >= 8 && offset + size <= all, broken);
    yield* seek(source, offset);
    const slice = part(source, offset, size);
    const head = bytesOf(slice, 0, Math.min(64, size)).slice();
    const name = machoArch(type, view.getUint32(at + 4, little));
    places.push({ name, offset, size });
    if (isAr(head)) {
      // one that shares bytes with another would only list the same files again.
      if (libraries.every((other) => offset >= other.offset + other.size || offset + size <= other.offset))
        for (const member of arMembers(slice)) yield member && { ...member, name: name + ' · ' + member.name, offset: offset + member.offset };
      libraries.push({ name, offset, size });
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
  matches: (head) => !!fatDirectory(viewOf(head)),
  open: (source) => ({ members: () => slices(source), open: ({ offset, size }: ArEntry) => storedContent(part(source, offset, size)) }),
};

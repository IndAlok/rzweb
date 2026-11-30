import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, cutOff, part, reaches, sameText, seek } from './bytes.js';
import { nameOf, storedContent, type Format, type Member, type Tools } from './container.js';

const broken = 'The directory of this archive is damaged.';
const signature = '!<arch>\n';

export interface ArEntry extends Member {
  size: number;
  offset: number;
}

const decimal = (text: string) => {
  check(/^\d+$/.test(text), broken);
  return Number(text);
};

export const isAr = (head: Uint8Array) => sameText(head, signature);

export function* arMembers(source: ByteSource, begins?: Tools['begins']): Generator<ArEntry | undefined, void, void> {
  let names: Uint8Array = new Uint8Array(0);
  for (let position = signature.length; ;) {
    for (const _ of seek(source, position)) yield;
    begins?.(position);
    if (!reaches(source, position + 60)) {
      // some tools leave a few blank bytes behind the last member.
      const rest = reaches(source, position) ? bytesOf(source, position) : undefined;
      check(rest?.every((byte) => !byte || byte === 32 || byte > 8 && byte < 14), cutOff);
      return;
    }
    const header = bytesOf(source, position, 60);
    check(header[58] === 96 && header[59] === 10, broken);
    let name = nameOf(header.subarray(0, 16)).trimEnd();
    let at = position + 60;
    let size = decimal(nameOf(header.subarray(48, 58)).trim());
    const end = at + size;
    position = end + size % 2;
    // symbol indexes, and the maps of a Microsoft library such as /<ECSYMBOLS>/.
    if (name === '/' || name === '/SYM64/' || name.startsWith('/<')) continue;
    if (name === '//') {
      check(size <= 1 << 24, broken);
      // names are found by byte, also when they are not plain ascii.
      names = bytesOf(source, at, size);
      continue;
    }
    if (name.startsWith('#1/')) {
      const length = decimal(name.slice(3));
      check(length <= size && length <= 4096, broken);
      name = nameOf(bytesOf(source, at, length)).replace(/\0+$/, '');
      at += length;
      size -= length;
    } else if (name.startsWith('/')) {
      // GNU ends a long name with a newline, Microsoft with a zero byte.
      const start = decimal(name.slice(1));
      const length = names.subarray(start).findIndex((byte) => !byte || byte === 10);
      check(length > 0 && length <= 4096 && (!start || !names[start - 1] || names[start - 1] === 10), broken);
      name = nameOf(names.subarray(start, start + length));
    }
    name = name.replace(/\/$/, '');
    if (size && !name.startsWith('__.SYMDEF')) yield { name, size, offset: at };
    for (const _ of seek(source, end)) yield;
    check(reaches(source, end), cutOff);
  }
}

export const ar: Format = {
  id: 'ar',
  name: 'Static library',
  endings: ['.a', '.lib', '.ar'],
  matches: isAr,
  open: (source, { begins }) => ({
    *members() {
      for (const member of arMembers(source, begins)) {
        if (member) this.end = member.offset + member.size + member.size % 2;
        yield member;
      }
    },
    open: ({ offset, size }: ArEntry) => storedContent(part(source, offset, size)),
  }),
};

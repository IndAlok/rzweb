import type { ByteSource } from '../fileBytes.js';
import { arMembers, isAr } from './ar.js';
import { bytesOf, check, part, sameText, viewOf } from './bytes.js';
import { Sha256Sum } from './checksums.js';
import { nameOf, verified, type Format } from './container.js';
import { cpioContent, cpioMembers, type CpioEntry } from './cpio.js';
import { tarContent, tarMembers, type TarEntry } from './tar.js';

interface DebEntry extends TarEntry {
  from: ByteSource;
}

export const deb: Format = {
  id: 'deb',
  name: 'Debian package',
  endings: ['.deb', '.udeb', '.ipk'],
  matches: (head) => isAr(head) && sameText(head, 'debian-binary', 8),
  open: (source, tools) => ({
    *members() {
      for (const member of arMembers(source)) {
        const [, kind] = /^(control|data)\.tar/.exec(member?.name ?? '') ?? [];
        if (!member || !kind) {
          yield;
          continue;
        }
        this.end = member.offset + member.size + member.size % 2;
        const packed = part(source, member.offset, member.size);
        const from = tools.unwrap(packed) ?? packed;
        for (const entry of tarMembers(from)) {
          if (!entry) {
            yield;
            continue;
          }
          const name = entry.name.replace(/^\.\//, '');
          yield { ...entry, from, name: name && kind === 'control' ? 'DEBIAN/' + name : name };
        }
      }
    },
    open: (entry: DebEntry) => tarContent(entry.from, entry),
  }),
};

const broken = 'The header of this package is damaged.';

// a table of numbered entries and a store that they point into.
function readHeader(source: ByteSource, at: number) {
  const head = viewOf(bytesOf(source, at, 16));
  check(head.getUint32(0) === 0x8eade801, broken);
  const [count, size] = [head.getUint32(8), head.getUint32(12)];
  check(count <= 1 << 16 && size <= 1 << 28, broken);
  const table = viewOf(bytesOf(source, at + 16, count * 16));
  const store = bytesOf(source, at + 16 + count * 16, size);
  const view = viewOf(store);
  const places = new Map<number, [number, number]>();
  for (let i = 0; i < count; i++) places.set(table.getUint32(i * 16), [table.getUint32(i * 16 + 8), table.getUint32(i * 16 + 12)]);
  const numbers = (tag: number, width: 2 | 4 | 8) => {
    const [from, count] = places.get(tag) ?? [0, 0];
    check(from + count * width <= size, broken);
    return Array.from({ length: count }, (_, i) => {
      const at = from + i * width;
      return width === 2 ? view.getUint16(at) : width === 4 ? view.getUint32(at) : view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
    });
  };
  const texts = (tag: number) => {
    let [from, count] = places.get(tag) ?? [0, 0];
    const found: string[] = [];
    for (; count; count--) {
      const end = store.indexOf(0, from);
      check(end >= from, broken);
      found.push(nameOf(store.subarray(from, end)));
      from = end + 1;
    }
    return found;
  };
  return { end: at + 16 + count * 16 + size, numbers, texts };
}

export const rpm: Format = {
  id: 'rpm',
  name: 'RPM package',
  endings: ['.rpm'],
  matches: (head) => viewOf(head).byteLength > 96 && viewOf(head).getUint32(0) === 0xedabeedb,
  open(source, tools) {
    const signature = readHeader(source, 96);
    // it is filled up to eight bytes.
    const start = Math.ceil(signature.end / 8) * 8;
    const header = readHeader(source, start);
    const [size] = [...signature.numbers(270, 8), ...signature.numbers(1000, 4)];
    const packed = part(source, header.end, source.size - header.end);
    const payload = tools.unwrap(packed) ?? packed;
    const names = () => {
      const folders = header.texts(1118);
      const inside = header.numbers(1116, 4);
      return header.texts(1117).map((name, i) => (folders[inside[i]] ?? '') + name);
    };
    const sizes = header.numbers(5008, 8);
    const files = names();
    const all = sizes.length ? sizes : header.numbers(1028, 4);
    const places = new Map(files.map((name, i) => [name, i]));
    const modes = header.numbers(1030, 2);
    const targets = header.texts(1036);
    // the bytes of a file with several names stand behind the last of them.
    const [devices, inodes, flags] = [1095, 1096, 1037].map((tag) => header.numbers(tag, 4));
    const isFile = (i: number) => (modes[i] & 0xf000) === 0x8000;
    const last = new Map<string, number>();
    const inode = (i: number) => devices[i] + ':' + inodes[i];
    // a file with the flag 64 is not in the package.
    files.forEach((_, i) => { if (isFile(i) && inodes[i] && !(flags[i] & 64)) last.set(inode(i), i); });
    const holder = (i: number) => isFile(i) ? last.get(inode(i)) ?? i : i;
    const sizeOf = (i: number) => (modes[i] & 0xf000) !== 0x4000 && holder(i) === i ? all[i] ?? 0 : 0;
    const digests = header.numbers(5011, 4)[0] === 8 ? header.texts(1035) : [];
    const bare = (name: string) => name.replace(/^\.?\//, '');
    return {
      end: size && start + size,
      *members() {
        const waiting = new Map<number, CpioEntry[]>();
        for (const entry of cpioMembers(payload, tools, sizeOf)) {
          const { index } = entry ?? {};
          if (entry && index !== undefined) {
            check(index < files.length, broken);
            entry.name = files[index];
            const type = modes[index] & 0xf000;
            if (type === 0x4000) entry.kind = 'folder';
            else if (type === 0xa000) Object.assign(entry, { kind: 'link', link: targets[index] });
            const from = holder(index);
            if (from !== index) waiting.set(from, [...waiting.get(from) ?? [], entry]);
            else for (const other of waiting.get(index) ?? []) Object.assign(other, { size: entry.size, at: entry.at });
          }
          if (entry) entry.name = bare(entry.name);
          yield entry;
        }
      },
      open(entry: CpioEntry) {
        const content = cpioContent(entry);
        const digest = digests[places.get('/' + entry.name) ?? -1];
        if (!/^[0-9a-f]{64}$/.test(digest ?? '')) return content;
        const expected = Uint8Array.from({ length: 32 }, (_, i) => parseInt(digest.slice(i * 2, i * 2 + 2), 16));
        return { ...content, unpack: () => verified(content.unpack(), new Sha256Sum(), expected) };
      },
    };
  },
};

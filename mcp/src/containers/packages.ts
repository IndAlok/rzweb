import type { ByteSource } from '../fileBytes.js';
import { arMembers, isAr } from './ar.js';
import { bytesOf, check, part, sameText, viewOf, wholeSize } from './bytes.js';
import { Sha256Sum } from './checksums.js';
import { nameOf, NAMES, verified, type Format } from './container.js';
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
      for (const member of arMembers(source, tools.begins)) {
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
const FILES = 2 ** 20;

function readHeader(source: ByteSource, at: number) {
  const head = viewOf(bytesOf(source, at, 16));
  check(head.getUint32(0) === 0x8eade801, broken);
  const [count, size] = [head.getUint32(8), head.getUint32(12)];
  check(count <= 1 << 16 && size <= 1 << 26, broken);
  const table = viewOf(bytesOf(source, at + 16, count * 16));
  const store = bytesOf(source, at + 16 + count * 16, size);
  const view = viewOf(store);
  const places = new Map<number, [number, number]>();
  for (let i = 0; i < count; i++) places.set(table.getUint32(i * 16), [table.getUint32(i * 16 + 8), table.getUint32(i * 16 + 12)]);
  const numbers = (tag: number, width: 2 | 4 | 8) => {
    const [from, count] = places.get(tag) ?? [0, 0];
    check(count <= FILES && from + count * width <= size, broken);
    return Array.from({ length: count }, (_, i) => {
      const at = from + i * width;
      return width === 2 ? view.getUint16(at) : width === 4 ? view.getUint32(at) : view.getUint32(at) * 2 ** 32 + view.getUint32(at + 4);
    });
  };
  const texts = (tag: number) => {
    const [from, count] = places.get(tag) ?? [0, 0];
    check(count <= FILES, broken);
    const starts = new Uint32Array(count + 1).fill(from);
    for (let i = 0; i < count; i++) {
      const end = store.indexOf(0, starts[i]);
      check(end >= starts[i] && end - starts[i] <= 4096, broken);
      starts[i + 1] = end + 1;
    }
    return { length: count, at: (i = count) => i < count ? nameOf(store.subarray(starts[i], starts[i + 1] - 1)) : undefined };
  };
  return { end: at + 16 + count * 16 + size, numbers, texts };
}

export const rpm: Format = {
  id: 'rpm',
  name: 'RPM package',
  endings: ['.rpm'],
  ready: wholeSize,
  matches: (head) => viewOf(head).byteLength > 96 && viewOf(head).getUint32(0) === 0xedabeedb,
  open(source, tools) {
    const signature = readHeader(source, 96);
    // the signature is padded to eight bytes.
    const start = Math.ceil(signature.end / 8) * 8;
    const header = readHeader(source, start);
    const [size] = [...signature.numbers(270, 8), ...signature.numbers(1000, 4)];
    const packed = part(source, header.end, source.size - header.end);
    const payload = tools.unwrap(packed) ?? packed;
    const [folders, names] = [1118, 1117].map(header.texts);
    const inside = header.numbers(1116, 4);
    // built on demand, because a long folder with many files makes long names out of little.
    const nameAt = (i: number) => (folders.at(inside[i]) ?? '') + names.at(i);
    const sizes = header.numbers(5008, 8);
    const all = sizes.length ? sizes : header.numbers(1028, 4);
    const modes = header.numbers(1030, 2);
    const targets = header.texts(1036);
    const [devices, inodes, flags] = [1095, 1096, 1037].map((tag) => header.numbers(tag, 4));
    const isFile = (i: number) => (modes[i] & 0xf000) === 0x8000;
    const last = new Map<string, number>();
    const inode = (i: number) => devices[i] + ':' + inodes[i];
    // a file with the flag 64 is not in the package.
    for (let i = 0; i < names.length; i++) if (isFile(i) && inodes[i] && !(flags[i] & 64)) last.set(inode(i), i);
    const holder = (i: number) => isFile(i) ? last.get(inode(i)) ?? i : i;
    const sizeOf = (i: number) => (modes[i] & 0xf000) !== 0x4000 && holder(i) === i ? all[i] ?? 0 : 0;
    const digests = header.numbers(5011, 4)[0] === 8 ? header.texts(1035) : undefined;
    const bare = (name: string) => name.replace(/^\.?\//, '');
    let places: Map<string, number> | undefined;
    const find = (name: string) => {
      if (places) return places.get(name);
      places = new Map();
      for (let i = 0, letters = 0; i < names.length && letters < NAMES; i++) {
        const full = nameAt(i);
        letters += full.length;
        places.set(full, i);
      }
      return places.get(name);
    };
    return {
      end: size && start + size,
      *members() {
        const waiting = new Map<number, CpioEntry[]>();
        for (const entry of cpioMembers(payload, tools, sizeOf)) {
          const { index } = entry ?? {};
          if (entry && index !== undefined) {
            check(index < names.length, broken);
            entry.name = nameAt(index);
            const type = modes[index] & 0xf000;
            if (type === 0x4000) entry.kind = 'folder';
            else if (type === 0xa000) Object.assign(entry, { kind: 'link', link: targets.at(index) });
            const from = holder(index);
            const others = waiting.get(from) ?? [];
            if (from !== index) {
              others.push(entry);
              waiting.set(from, others);
            } else {
              for (const other of others) Object.assign(other, { size: entry.size, at: entry.at });
              waiting.delete(from);
            }
          }
          if (entry) entry.name = bare(entry.name);
          yield entry;
        }
      },
      open(entry: CpioEntry) {
        const content = cpioContent(entry);
        const digest = digests?.at(entry.index ?? find('/' + entry.name)) ?? '';
        if (!/^[0-9a-f]{64}$/.test(digest)) return content;
        const expected = Uint8Array.from({ length: 32 }, (_, i) => parseInt(digest.slice(i * 2, i * 2 + 2), 16));
        return { ...content, unpack: () => verified(content.unpack(), new Sha256Sum(), expected) };
      },
    };
  },
};

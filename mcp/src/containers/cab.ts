import type { ByteSource } from '../fileBytes.js';
import { bytesOf, check, Input, nothing, Output, part, sameText, seek, viewOf, type Chunks } from './bytes.js';
import { chunksOf, dosName, nameOf, type Format, type Member } from './container.js';
import { inflate } from './inflate.js';
import { Lzx } from './lzx.js';

const broken = 'The directory of this cabinet is damaged.';

interface Entry extends Member {
  size: number;
  folder: number;
  at: number;
}

interface Folder {
  at: number;
  blocks: number;
  kind: number;
  // how far its files reach.
  size: number;
}

// exclusive or of its words. what is left over at the end counts from the high byte down.
function sumOf(bytes: Uint8Array, sum: number) {
  const view = viewOf(bytes);
  let at = 0;
  for (; at + 4 <= bytes.length; at += 4) sum ^= view.getUint32(at, true);
  let rest = 0;
  for (; at < bytes.length; at++) rest = rest << 8 | bytes[at];
  return sum ^ rest;
}

function* unpackFolder(source: ByteSource, { at, blocks, kind, size: whole }: Folder, reserved: number): Chunks {
  const lzx = (kind & 15) === 3 ? new Lzx(kind >> 8 & 31) : undefined;
  const out = new Output(1 << 15);
  // the block behind the last whole file can end in another cabinet.
  for (let i = 0, done = 0; i < blocks && done < whole; i++) {
    for (const _ of seek(source, at)) yield nothing;
    const head = bytesOf(source, at, 8 + reserved).slice();
    const view = viewOf(head);
    const [sum, packed, size] = [view.getUint32(0, true), view.getUint16(4, true), view.getUint16(6, true)];
    const data = bytesOf(source, at + head.length, packed);
    check(!sum || (sumOf(head.subarray(4), sumOf(data, 0)) >>> 0) === sum, 'The checksum of a block is wrong. The file is damaged.');
    at += head.length + packed;
    let written = 0;
    if (lzx) {
      const frame = lzx.frame(data, size);
      written = frame.length;
      yield frame;
    } else if (kind & 15) {
      check(sameText(data, 'CK'), broken);
      const input = new Input({ data, size: packed, read: (from, target) => target.set(data.subarray(from, from + target.length)) }, 2);
      for (const chunk of inflate(input, { out })) {
        written += chunk.length;
        yield chunk;
      }
    } else {
      written = packed;
      yield data;
    }
    check(written === size, 'A block has the wrong size. The file is damaged.');
    done += size;
  }
}

export const cab: Format = {
  id: 'cab',
  name: 'Cabinet',
  endings: ['.cab', '.msu'],
  // the list of files can stand behind all that is packed.
  ready: (source) => seek(source, viewOf(bytesOf(source, 16, 4)).getUint32(0, true)),
  matches: (head) => sameText(head, 'MSCF\0\0\0\0'),
  open(source, tools) {
    const head = viewOf(bytesOf(source, 0, 36));
    const flags = head.getUint16(30, true);
    const input = new Input(source, 36);
    let folderExtra = 0;
    let blockExtra = 0;
    if (flags & 4) {
      const size = input.u16();
      folderExtra = input.byte();
      blockExtra = input.byte();
      input.take(size);
    }
    const text = (input: Input) => {
      const bytes: number[] = [];
      for (let byte = input.byte(); byte; byte = input.byte()) check(bytes.push(byte) < 1024, broken);
      return Uint8Array.from(bytes);
    };
    // the names of the cabinets before and after this one.
    for (let i = (flags & 1 ? 2 : 0) + (flags & 2 ? 2 : 0); i; i--) text(input);
    const folders = Array.from({ length: head.getUint16(26, true) }, (): Folder => {
      const folder = { at: input.u32(), blocks: input.u16(), kind: input.u16(), size: 0 };
      input.take(folderExtra);
      return folder;
    });
    const files = new Input(source, head.getUint32(16, true));
    const entries = Array.from({ length: head.getUint16(28, true) }, (): Entry => {
      const [size, at, folder] = [files.u32(), files.u32(), files.u16()];
      files.take(4);
      const attributes = files.u16();
      const name = (attributes & 128 ? nameOf : dosName)(text(files));
      const entry: Entry = { name: name.replace(/\\/g, '/'), size, at, folder };
      const { kind } = folders[folder] ?? {};
      if (folder > 0xfffc) entry.closed = 'It continues in another cabinet of the same set.';
      else if (kind === undefined) entry.closed = 'Its place in the file is wrong.';
      else if ((kind & 15) === 2) entry.closed = 'It was packed with Quantum, which is not supported.';
      else if ((kind & 15) > 3) entry.closed = 'It was packed in an unknown way.';
      else folders[folder].size = Math.max(folders[folder].size, at + size);
      return entry;
    });
    const held = new Map<number, ByteSource>();
    return {
      end: head.getUint32(8, true),
      *members() { yield* entries; },
      open({ folder, at, size }: Entry) {
        if (!held.has(folder)) held.set(folder, tools.hold({ size: folders[folder].size, unpack: () => unpackFolder(source, folders[folder], blockExtra) }));
        const whole = held.get(folder)!;
        return { size, stored: part(whole, at, size), unpack: () => chunksOf(whole, at, size) };
      },
    };
  },
};

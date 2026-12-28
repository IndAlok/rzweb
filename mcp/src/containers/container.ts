import { sameBytes, type ByteSource } from '../fileBytes.js';
import { ToolError } from '../toolError.js';
import type { Checksum } from './checksums.js';
import { agreed, agreeing, bytesOf, check, CHUNK, cutOff, Input, isUnpacked, nothing, originOf, reaches, seek, sizeOf, SMALL, type Chunks, type Unpacked } from './bytes.js';
import type { TextLayout } from './hexText.js';

export interface Member {
  // the way the container writes it. it can hold anything and is never a path on this computer.
  name: string;
  // absent when only unpacking can tell.
  size?: number;
  kind?: 'folder' | 'link' | 'device';
  // where it begins in the container, when it lies there as it is and is known by that.
  offset?: number;
  // where a link points to.
  link?: string;
  // why it can't be opened.
  closed?: string;
  // where a file without a header of its own belongs in memory, when the container says so.
  place?: Placement;
}

export interface Placement {
  arch?: string;
  bits?: number;
  bigEndian?: boolean;
  cpu?: string;
  base: number;
  entry?: number;
  // when its parts belong to different places. each says where in the file it begins.
  regions?: { offset: number; address: number; size: number }[];
  // how its text was written, when it came as text.
  text?: TextLayout;
}

export interface Content {
  size?: number;
  // how much it takes in the container.
  packed?: number;
  // its bytes, when they can be read in any order.
  stored?: ByteSource;
  // all of them in order. this also checks the checksum.
  unpack(): Chunks;
}

export interface Container {
  // undefined means that it is still looking.
  members(): Generator<Member | undefined, void, void>;
  // goes in short steps to what `open` reads of a member.
  reach?(member: Member): Generator<undefined, void, void>;
  open(member: Member): Content;
  // what else there is to say about it.
  notes?: string[];
  // where it ends, as far as it was read. other things can follow it.
  end?: number;
}

export interface Tools {
  // the name of the file, if it has one.
  name?: string;
  // the content as a file that can be read in any order.
  hold(content: Content): ByteSource;
  // what is in a file that holds just one packed file, or nothing.
  unwrap(source: ByteSource): ByteSource | undefined;
  // told of every header from which on nothing before it matters. it ends the reading by an error when that leads nowhere.
  begins?(at: number): void;
}

export interface Format {
  id: string;
  name: string;
  // how such files are named.
  endings: string[];
  wraps?: boolean;
  // unpacks in short steps what `open` needs: the file's size, or what stands at its end.
  ready?(source: ByteSource): Generator<undefined, unknown, void>;
  matches(head: Uint8Array, source: ByteSource): boolean;
  text?: boolean;
  open(source: ByteSource, tools: Tools): Container;
}

// cap on all names and link targets together. nested folders make long ones out of little.
export const NAMES = 2 ** 27;
export const roomOf = (text = '') => /[^\0-\xff]/.test(text) ? text.length * 2 : text.length;
export const HEAD = 4096;
export const headOf = (source: ByteSource) => bytesOf(source, 0, reaches(source, HEAD) ? HEAD : source.size);

// a stretch of a file in pieces. empty ones come while it still looks for the beginning.
export function* chunksOf(source: ByteSource, at = 0, size = source.size - at): Chunks {
  for (let done = 0; done < size;) {
    for (const _ of seek(source, at + done)) yield nothing;
    const piece = bytesOf(source, at + done, Math.min(CHUNK, size - done));
    done += piece.length;
    yield piece;
  }
}

export const storedContent = (stored: ByteSource): Content => ({ stored, size: stored.size, packed: Math.min(stored.size, originOf(stored)), unpack: () => chunksOf(stored) });

const BLOCK = 1 << 20;

export class Room {
  private readonly blocks = new Map<string, Uint8Array>();
  private owners = 0;

  constructor(private readonly count = 64, private readonly origin = Infinity) {}

  hold(content: Content): ByteSource {
    if (content.stored) return content.stored;
    const { blocks, count, origin } = this;
    const owner = ++this.owners;
    let running: Chunks | undefined;
    let free = false;
    let chunk: Uint8Array = nothing;
    let used = 0;
    let next = 0;
    let end = Infinity;

    const keep = (index: number, block: Uint8Array) => {
      const key = owner + ':' + index;
      blocks.delete(key);
      if (blocks.size >= count) blocks.delete(blocks.keys().next().value!);
      blocks.set(key, block);
      return block;
    };
    let block: Uint8Array | undefined;
    let filled = 0;
    function* advance(): Generator<undefined, void, void> {
      const index = next;
      while (filled < BLOCK) {
        if (used === chunk.length) {
          if (!running) {
            free = agreed;
            running = free ? agreeing(content.unpack()) : content.unpack();
          }
          const { value, done } = running.next();
          if (done) {
            end = next * BLOCK + filled;
            block = block?.slice(0, filled);
            break;
          }
          chunk = value;
          used = 0;
          yield;
          if (next !== index || agreed && !free) return;
          continue;
        }
        const piece = chunk.subarray(used, used + BLOCK - filled);
        block ??= new Uint8Array(BLOCK);
        block.set(piece, filled);
        used += piece.length;
        filled += piece.length;
      }
      keep(next++, block ?? nothing);
      block = undefined;
      filled = 0;
    }
    const restart = () => {
      running?.return();
      running = undefined;
      chunk = nothing;
      block = undefined;
      used = next = filled = 0;
    };
    const known = (index: number) => blocks.get(owner + ':' + index);
    function* reach(index: number): Generator<undefined, void, void> {
      if (known(index) || index * BLOCK >= end) return;
      try {
        if (next > index) restart();
        while (next <= index && next * BLOCK < end) {
          // a decoder run without agreement can have dropped data far back.
          if (agreed && !free) restart();
          yield* advance();
        }
      } catch (error) {
        // restart, so that the next caller gets the same error, not the end of the file.
        restart();
        throw error;
      }
    }
    const reachNow = (index: number) => finish(reach(index));

    const source: Unpacked = {
      origin,
      get known() {
        return Math.min(content.size ?? Infinity, end) <= SMALL;
      },
      get sized() {
        return content.size !== undefined || end < Infinity;
      },
      get size() {
        if (end === Infinity) {
          if (content.size !== undefined) return content.size;
          while (end === Infinity) reachNow(next);
        }
        return end;
      },
      reaches(place) {
        if (end === Infinity && content.size !== undefined) return place <= content.size;
        if (place > end) return false;
        if (place > next * BLOCK) reachNow(Math.ceil(place / BLOCK) - 1);
        return place <= end;
      },
      until: (at) => Math.min(content.size ?? Infinity, end, (Math.floor(at / BLOCK) + 1) * BLOCK),
      *seek(at) {
        yield* reach(Math.floor(at / BLOCK));
      },
      read(at, target) {
        for (let done = 0; done < target.length;) {
          const index = Math.floor((at + done) / BLOCK);
          if (!known(index)) reachNow(index);
          const block = known(index);
          const piece = block?.subarray(at + done - index * BLOCK, at + target.length - index * BLOCK);
          check(piece?.length, cutOff);
          keep(index, block!);
          target.set(piece!, done);
          done += piece!.length;
        }
      },
    };
    return source;
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const codePage437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';

// names are utf-8 almost everywhere. older ones were written in what the computer used.
export function nameOf(bytes: Uint8Array, old = '') {
  let plain = '';
  if (bytes.length < 13) for (const byte of bytes) {
    if (byte > 127) {
      plain = '';
      break;
    }
    plain += String.fromCharCode(byte);
  }
  if (plain || !bytes.length) return plain;
  try {
    return utf8.decode(bytes);
  } catch {
    return Array.from(bytes, (byte) => byte > 127 && old ? old[byte - 128] : String.fromCharCode(byte)).join('');
  }
}
export const dosName = (bytes: Uint8Array) => nameOf(bytes, codePage437);

export function text(bytes: Uint8Array) {
  const end = bytes.indexOf(0);
  return nameOf(end < 0 ? bytes : bytes.subarray(0, end));
}

export function* verified(chunks: Chunks, sum: Checksum, expected: Uint8Array): Chunks {
  for (const chunk of chunks) {
    sum.update(chunk);
    yield chunk;
  }
  check(sameBytes(sum.digest(), expected.slice()), 'The checksum of the unpacked file is wrong. The file is damaged.');
}

export function* joined(chunks: Chunks, most = 1 << 24): Generator<undefined, Uint8Array, void> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  for (const chunk of chunks) {
    size += chunk.length;
    if (size > most) throw new ToolError('too-large', `It is larger than ${(most / 2 ** 20).toLocaleString('en')} MiB when it is unpacked.`);
    if (chunk.length) pieces.push(chunk.slice());
    yield;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return bytes;
}

export function finish<T>(work: Generator<unknown, T, void>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

export const whole = (chunks: Chunks, most?: number) => finish(joined(chunks, most));

export function single(source: ByteSource, member: Member, unpack: (input: Input) => Chunks, start = 0): Container {
  const container: Container = {
    *members() { yield member; },
    open: () => ({
      size: member.size,
      packed: sizeOf(source),
      *unpack() {
        const input = new Input(source, start);
        // only a packed source can hold a lot of nothing.
        if (isUnpacked(source)) input.quiet = 0;
        try {
          for (const chunk of unpack(input)) {
            yield chunk;
            if (chunk.length) input.quiet = Math.min(input.quiet, 0);
          }
          input.complete ||= input.position;
        } finally {
          container.end = input.complete;
        }
      },
    }),
  };
  return container;
}

export function innerName(name = '', endings: Record<string, string>) {
  const lower = name.toLowerCase();
  for (const [ending, instead] of Object.entries(endings))
    if (lower.endsWith(ending) && lower.length > ending.length) return name.slice(0, -ending.length) + instead;
  return name || 'unpacked';
}

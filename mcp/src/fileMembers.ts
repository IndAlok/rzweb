import { fileHeader, machoArch } from './fileHeader.js';

export interface FileMember {
  name: string;
  offset: number;
  length: number;
}

// what is needed of a blob. its bytes are read when they are asked for.
export interface FileParts {
  readonly size: number;
  slice(start: number, end?: number): FileParts;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

const decoder = new TextDecoder();
const maxEntries = 4096;

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid or truncated object directory.');
}

function decimal(text: string) {
  check(/^\d+$/.test(text));
  return Number(text);
}

function displayName(name: string) {
  return name.replace(/[\\/\p{Cc}\p{Cf}]/gu, '_').slice(0, 180) || 'member';
}

const signature = '!<arch>\n';
const ascii = (bytes: Uint8Array) => String.fromCharCode(...bytes);

// Fetch archive headers without copying a potentially large archive to memory.
async function archive(file: FileParts, step: () => void) {
  const members: FileMember[] = [];
  let names = new Uint8Array();
  let position = signature.length;
  while (position < file.size) {
    step();
    const header = new Uint8Array(await file.slice(position, position + 60).arrayBuffer());
    // some tools leave a few blank bytes behind the last member.
    if (header.length < 60 && header.every(byte => !byte || /\s/.test(String.fromCharCode(byte)))) break;
    check(header.length === 60 && ascii(header.subarray(58)) === '`\n');
    let name = decoder.decode(header.subarray(0, 16)).trimEnd();
    let offset = position + 60;
    let length = decimal(ascii(header.subarray(48, 58)).trim());
    check(offset + length <= file.size);
    position = offset + length + (length % 2);
    // symbol indexes, and the maps of a Microsoft library such as /<ECSYMBOLS>/.
    if (name === '/' || name === '/SYM64/' || name.startsWith('/<')) continue;
    if (name === '//') {
      check(length <= 4 * 1024 * 1024);
      // names are indexed by byte, including non-ASCII names.
      names = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
      continue;
    }
    if (name.startsWith('#1/')) {
      const size = decimal(name.slice(3));
      check(size <= length && size <= 4096);
      name = (await file.slice(offset, offset + size).text()).replace(/\0+$/, '');
      offset += size;
      length -= size;
    } else if (name.startsWith('/')) {
      // GNU ends a long name with a newline, Microsoft with a zero byte.
      const start = decimal(name.slice(1));
      const size = names.subarray(start).findIndex(byte => !byte || byte === 10);
      check(size > 0 && size <= 4096 && (!start || !names[start - 1] || names[start - 1] === 10));
      name = decoder.decode(names.subarray(start, start + size));
    }
    name = name.replace(/\/$/, '');
    if (length && !name.startsWith('__.SYMDEF')) members.push({ name: displayName(name), offset, length });
  }
  return members;
}

export async function fileMembers(file: FileParts, signal?: AbortSignal): Promise<FileMember[]> {
  const first = await file.slice(0, 8).arrayBuffer();
  if (first.byteLength < 8) return [];
  let entries = 0;
  const step = () => {
    signal?.throwIfAborted();
    if (++entries > maxEntries) throw new Error('Archive directory exceeds ' + maxEntries + ' entries.');
  };
  if (decoder.decode(first) === signature) return archive(file, step);
  const header = new DataView(first);
  const magic = header.getUint32(0);
  if (![0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(magic)) return [];
  const little = magic === 0xbebafeca || magic === 0xbfbafeca;
  const wide = header.getUint32(0, little) === 0xcafebabf;
  const count = header.getUint32(4, little);
  // Java class files share the first four bytes.
  if (!count || count > maxEntries || (magic === 0xcafebabe && count >= 45)) return [];
  const stride = wide ? 32 : 20;
  const end = 8 + count * stride;
  check(end <= file.size);
  const directory = new DataView(await file.slice(8, end).arrayBuffer());
  const members: FileMember[] = [];
  const slices: Array<{ offset: number; length: number }> = [];
  for (let i = 0; i < count; i++) {
    step();
    const pos = i * stride;
    const type = directory.getUint32(pos, little);
    const offset = wide ? Number(directory.getBigUint64(pos + 8, little)) : directory.getUint32(pos + 8, little);
    const length = wide ? Number(directory.getBigUint64(pos + 16, little)) : directory.getUint32(pos + 12, little);
    check(offset >= end && length >= 8 && offset + length <= file.size);
    slices.push({ offset, length });
    const name = machoArch(type, directory.getUint32(pos + 4, little));
    const slice = file.slice(offset, offset + length);
    const prefix = await slice.slice(0, 64).arrayBuffer();
    if (decoder.decode(prefix.slice(0, 8)) === signature) {
      for (const member of await archive(slice, step)) {
        members.push({ ...member, name: name + ' · ' + member.name, offset: offset + member.offset });
      }
      continue;
    }
    const info = fileHeader(prefix);
    check(info?.[0] === 'Mach-O' && new DataView(prefix).getUint32(4, info[3] === 'little endian') === type);
    members.push({ name, offset, length });
  }
  slices.sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < slices.length; i++) check(slices[i - 1].offset + slices[i - 1].length <= slices[i].offset);
  return members;
}

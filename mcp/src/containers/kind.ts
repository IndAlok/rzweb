import { fileHeader } from '../fileHeader.js';
import { sameText, viewOf } from './bytes.js';
import { formats, isPacker } from './formats.js';

// what the first bytes of a file say about it.
export interface Kind {
  name: string;
  program?: boolean;
  // it has files of its own.
  container?: string;
  // it holds just one file most of the time.
  packs?: boolean;
  damaged?: string;
}

const program = (name: string): Kind => ({ name, program: true });

const signatures: [string, string][] = [
  ['\x89PNG\r\n\x1a\n', 'PNG image'],
  ['\xff\xd8\xff', 'JPEG image'],
  ['GIF8', 'GIF image'],
  ['RIFF', 'RIFF media'],
  ['OggS', 'Ogg media'],
  ['\x00\x00\x01\x00', 'Icon'],
  ['%PDF-', 'PDF document'],
  ['SQLite format 3\0', 'SQLite database'],
  ['wOFF', 'Font'],
  ['wOF2', 'Font'],
  ['\0\x01\0\0\0', 'Font'],
  ['OTTO', 'Font'],
  ['\x03\0\x08\0', 'Android binary XML'],
  ['\x02\0\x0c\0', 'Android resources'],
  ['\xd0\x0d\xfe\xed', 'Device tree'],
  ['bplist00', 'Property list'],
  ['BC\xc0\xde', 'LLVM bitcode'],
  ['-----BEGIN ', 'PEM text'],
];

export function kindOf(head: Uint8Array): Kind | undefined {
  if (!head.length) return { name: 'Empty' };
  const header = fileHeader(head.slice().buffer);
  if (header) return program(header[0].startsWith('PE') ? 'PE ' + header[1] : header.slice(0, 2).join(' '));
  if (sameText(head, 'dex\n') || sameText(head, 'cdex')) return program('Android DEX');
  if (sameText(head, 'MZ') && head.length > 63) return program('DOS program');
  if (sameText(head, '\x7fELF')) return program('ELF');
  const view = viewOf(head);
  if (head.length > 9 && view.getUint32(0) === 0xcafebabe && view.getUint32(4) >= 45) return program('Java class');
  const container = formats.find(({ matches }) => {
    try {
      return matches(head, { size: head.length, data: head, read: (at, target) => target.set(head.subarray(at, at + target.length)) });
    } catch {
      return false;
    }
  });
  if (container) return { name: container.name, container: container.id, packs: container.wraps || isPacker(container) || undefined };
  const known = signatures.find(([magic]) => sameText(head, magic));
  if (known) return { name: known[1] };
  if (sameText(head, '#!')) return { name: 'Script' };
  return isText(head) ? { name: 'Text' } : undefined;
}

function isText(head: Uint8Array) {
  if (head[0] === 0xff && head[1] === 0xfe || head[0] === 0xfe && head[1] === 0xff) return true;
  let strange = 0;
  for (const byte of head) {
    if (!byte) return false;
    if (byte < 32 && (byte < 8 || byte > 13) && byte !== 27) strange++;
  }
  return strange * 50 <= head.length && (/^[\x09-\x0d\x1b\x20-\x7e]*$/.test(String.fromCharCode(...head.subarray(0, 512))) || utf8(head));
}

function utf8(head: Uint8Array) {
  try {
    // the last letter can be cut off.
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

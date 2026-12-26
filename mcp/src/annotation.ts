import { address64, addressValue } from './location.js';
import { literal } from './command.js';
import { parseNativeJson } from './nativeJson.js';

type Run = (command: string) => string;
export interface AnnotationEdit {
  kind: 'comment' | 'function' | 'highlight';
  address: number | string;
  // an empty comment or colour removes the old one.
  value: string;
}

export interface AnnotationReceipt extends AnnotationEdit {
  address: string;
  previous: string;
  changed: boolean;
}

// the colours that ecHj tells apart, in the order of their terminal codes.
const listedColors = { red: '#7f0000', green: '#007f00', yellow: '#7f7f00', blue: '#00007f', magenta: '#7f007f', cyan: '#007f7f' };
export type HighlightColor = keyof typeof listedColors;
export const highlightColors = Object.keys(listedColors) as HighlightColor[];

// a colour from the terminal keeps the text of rizin.
export const colorName = (listed: string): string => highlightColors.find(name => listedColors[name] === listed) ?? listed;

// the highlights in a report of ecHj.
export function readHighlights(report: string) {
  const rows = parseNativeJson(report) as { offset: number | string; color: string }[];
  return new Map(rows.map(({ offset, color }) => [addressValue(offset)!, colorName(color)]));
}

export function commentArgument(text: string) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 8192) throw new Error('Comments can contain up to 8192 UTF-8 bytes.');
  if (text.includes('\0') || new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== text)
    throw new Error('Comments must be valid Unicode without NUL.');
  // CCu and fC take an encoded argument, which keeps the text of a person out of the command.
  return 'base64:' + btoa(String.fromCharCode(...bytes));
}

// rizin takes any text, but drops blanks before it, and a quoted backslash stays doubled.
export function checkFunctionName(name: string) {
  if (!/^(?!\s)[^\p{Cc}\\]{1,255}$/u.test(name)) throw new Error('A function name has 1 to 255 characters, no backslash, no control characters and no blank at its start.');
  return name;
}

export function functionName(run: Run, address: string) {
  const rows = parseNativeJson(run('afij @ ' + address));
  if (!Array.isArray(rows)) throw new Error('Could not read the function.');
  const row = rows.find((item) => address64(item?.offset) === address);
  if (!row || typeof row.name !== 'string') throw new Error('Select the start of an analyzed function.');
  return row.name;
}

// before the snapshot for a rollback, because nothing here changes the core.
export function prepareAnnotation(run: Run, edit: AnnotationEdit) {
  const { kind, value } = edit;
  const address = address64(edit.address);
  if (!address || address === '0xffffffffffffffff') throw new Error('An exact annotation address is required.');
  if (!['comment', 'function', 'highlight'].includes(kind)) throw new Error('Unknown annotation.');
  if (kind === 'function') checkFunctionName(value);
  if (kind === 'highlight' && value && !(highlightColors as string[]).includes(value)) {
    throw new Error('Choose one of the colors ' + highlightColors.join(', ') + '.');
  }
  const argument = kind === 'comment' && value ? commentArgument(value) : value;
  const read = () => kind === 'function' ? functionName(run, address)
    : kind === 'highlight' ? readHighlights(run('ecHj')).get(addressValue(address)!) ?? ''
    : run('CC. @ ' + address).replace(/\n$/, '');
  const previous = read();
  const receipt: AnnotationReceipt = { kind, address, previous, value, changed: previous !== value };
  return {
    receipt,
    apply() {
      if (!receipt.changed) return;
      if (kind === 'comment') {
        // CC appends and CCu alone ignores a substring of the old comment.
        if (previous) run('CC- @ ' + address);
        if (argument) run('CCu ' + argument + ' @ ' + address);
      } else if (kind === 'highlight') run((value ? 'ecHi ' + value : 'ecH-') + ' @ ' + address);
      else run('afn ' + literal(value) + ' @ ' + address);
      if (read() !== value) throw new Error('Rizin did not retain the requested ' + (kind === 'function' ? 'function name' : kind) + '.');
    },
  };
}

const escapes: Record<string, string> = {
  n: '\n', r: '\r', t: '\t', f: '\f', b: '\b', v: '\v', a: '\x07', '\\': '\\',
};

export const byteArray = (bytes: string) => Uint8Array.from(bytes, c => c.charCodeAt(0));

// the utf-8 bytes of a text that rizin escaped, one character each.
export function escapedBytes(text: string) {
  return Array.from(new TextEncoder().encode(text), byte => String.fromCharCode(byte)).join('')
    .replace(/\\(?:x([0-9a-f]{2})|([nrtfbva\\]))/g, (_, hex, letter) =>
      hex ? String.fromCharCode(parseInt(hex, 16)) : escapes[letter]);
}

function decodeListedComment(listed: string) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(byteArray(escapedBytes(listed)));
  } catch {
    // the bytes are not UTF-8.
    return listed;
  }
}

// what rizin writes by itself, with the name of the section.
export const nativeComment = /^(?:\[\d+\] \S+ (?:section|segment) size \d+ named (.*)|switch table \(\d+ cases\) at 0x[0-9a-f]+)$/;

// tells which comments of CClj rizin wrote itself: at the start of each section and segment, and at each switch.
// with more text behind it, it is somebody's own. raw is set for a file without a header, which has no sections.
export function nativeComments(run: Run, raw: boolean) {
  const names = new Set((raw ? [] : ['iSj', 'iSSj']).flatMap(report => (parseNativeJson(run(report)) as { name: string }[]).map(row => row.name)));
  return (listed: string) => {
    const [found, section] = nativeComment.exec(decodeListedComment(listed)) ?? [];
    return found !== undefined && (section === undefined || names.has(section));
  };
}

// CClj escapes backslashes, control characters and every byte of non-ASCII text.
export function decodeComments<T>(rows: T[]): T[] {
  return rows.map(row => {
    const name = (row as { name?: unknown } | null)?.name;
    return typeof name === 'string' ? { ...row, name: decodeListedComment(name) } : row;
  });
}

// pdj and pdfj use base64 for the comment field, even when the bytes are UTF-8.
export function decodeInstructionComment(input?: string) {
  if (!input) return undefined;
  try {
    const bytes = Uint8Array.from(atob(input), c => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    // some older plug-ins return text directly.
    return input;
  }
}

// the lists of marks have the bytes of a text in base64.
export function decodeMarkedText(input: string) {
  const bytes = atob(input);
  try {
    // rizin can cut a long text inside its last letter. a last byte after plain ascii is a letter of an 8-bit text.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(byteArray(bytes), { stream: true });
    return /[^\u0000-\u007f]/.test(text) || text.length === bytes.length ? text : bytes;
  } catch {
    // one letter for each byte of an 8-bit text.
    return bytes;
  }
}

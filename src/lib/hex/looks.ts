import { HEX, printable } from './text';

// what each value looks like in the bytes and in the text beside them.
const values = HEX.map((_, byte) => byte);
export const LETTERS = values.map(byte => printable(byte) ? String.fromCharCode(byte) : '·');
export const LOOKS = values.map(byte => byte === 0 ? 'text-ink-3' : byte === 255 ? 'text-data' : printable(byte) ? 'text-text' : byte < 32 || byte === 127 ? 'text-ink-2' : 'text-ink');

// neighbours that look the same are one piece of text.
export function piecesOf(bytes: Uint8Array, write: readonly string[]) {
  const pieces: { text: string; look: string }[] = [];
  for (const byte of bytes) {
    const last = pieces[pieces.length - 1];
    if (last?.look === LOOKS[byte]) last.text += write[byte]; else pieces.push({ text: write[byte], look: LOOKS[byte] });
  }
  return pieces;
}

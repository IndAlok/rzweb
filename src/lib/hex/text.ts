import { halfWidth } from '../../../mcp/src/location';

// every byte as two digits.
export const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));
export const printable = (byte: number) => byte >= 32 && byte < 127;

// controls, direction marks and other characters that nobody would see.
// eslint-disable-next-line no-control-regex
const hidden = /[\u0000-\u001f\u007f-\u00a0\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u205f-\u206f\ufeff\ufff0-\uffff]/g;
const short: Record<string, string> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

export const visibleCharacters = (text: string) => text.replace(hidden, letter => short[letter] ?? '\\u{' + letter.charCodeAt(0).toString(16) + '}');

// the bytes of a pasted text: pairs of hex digits as they are written in code, in dumps and by other tools.
export function pastedHex(text: string): Uint8Array | null {
  const digits = text.replace(/0x|\\x|[\s,;:{}[\]-]/gi, '');
  if (!digits || digits.length % 2 || !/^[0-9a-f]+$/i.test(digits)) return null;
  const bytes = new Uint8Array(digits.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function hexOf(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += HEX[byte];
  return text;
}

// an offset as somebody writes it, or a step from the one here.
export function parseOffset(text: string, here: number, size: number): number | null {
  const [, sign, digits] = /^([+-]?)\s*(0x[0-9a-f]+|[0-9]+|[0-9a-f]+h)$/i.exec(halfWidth(text).trim()) ?? [];
  if (!digits) return null;
  const value = /h$/i.test(digits) ? parseInt(digits, 16) : Number(digits);
  const offset = sign === '+' ? here + value : sign === '-' ? here - value : value;
  return Number.isSafeInteger(offset) && offset >= 0 && offset < size ? offset : null;
}

// what somebody wrote or pasted: hex digits, or else a text.
export const bytesFrom = (text: string) => pastedHex(text) ?? new TextEncoder().encode(text);

export const countText = (count: number) => count === 1 ? '1 byte' : count.toLocaleString('en-US') + ' bytes';

// a range up to the byte before to, as the status line says it.
export const rangeText = (from: number, to: number) => to - from > 1
  ? `0x${from.toString(16)} to 0x${(to - 1).toString(16)}, ${countText(to - from)}`
  : '0x' + from.toString(16);

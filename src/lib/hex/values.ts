import { visibleCharacters } from './text';

export interface ByteValue {
  name: string;
  // the bytes it is made of. zero when there are too few.
  size: number;
  text: string | null;
  // what a field starts with, where that is not the text.
  start?: string;
  // the bytes that would show as this text, or why there are none.
  parse: (text: string) => Uint8Array | string;
}

// texts are read this far.
export const VALUE_BYTES = 256;
const TEXT_SHOWN = 80;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// safari 14 reads no 64 bits at once.
function readBits(bytes: Uint8Array, big: boolean) {
  let value = 0n;
  for (let i = 0; i < bytes.length; i++) value = (value << 8n) | BigInt(bytes[big ? i : bytes.length - 1 - i]);
  return value;
}

function writeBits(value: bigint, size: number, big: boolean) {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[big ? size - 1 - i : i] = Number((value >> BigInt(i * 8)) & 255n);
  return bytes;
}

function parseInteger(text: string, size: number, signed: boolean, big: boolean): Uint8Array | string {
  const [, minus, digits] = /^([+-]?)\s*(0x[0-9a-f]+|0b[01]+|0o[0-7]+|[0-9]+)$/i.exec(text.replace(/_/g, '').trim()) ?? [];
  if (!digits) return 'Enter a whole number, for example 42 or 0x2a.';
  const value = minus === '-' ? -BigInt(digits) : BigInt(digits);
  const all = 1n << BigInt(size * 8);
  const [least, most] = [signed ? -(all >> 1n) : 0n, signed ? (all >> 1n) - 1n : all - 1n];
  // digits of a base of two stand for the bits.
  if (value < least || value > (/^0[xbo]/i.test(digits) && !minus ? all - 1n : most)) return `Enter a number from ${least} to ${most}.`;
  return writeBits(value, size, big);
}

function fromHalf(bits: number) {
  const [sign, exponent, part] = [bits >> 15 ? -1 : 1, (bits >> 10) & 31, bits & 1023];
  if (exponent === 31) return part ? NaN : sign * Infinity;
  return sign * (exponent ? 2 ** (exponent - 15) * (1 + part / 1024) : 2 ** -14 * (part / 1024));
}

function toHalf(value: number) {
  if (Number.isNaN(value)) return 0x7e00;
  const sign = value < 0 || Object.is(value, -0) ? 0x8000 : 0;
  const size = Math.abs(value);
  // half of the last step above the largest one.
  if (size >= 65520) return sign | 0x7c00;
  const exponent = Math.max(-14, Math.floor(Math.log2(size || 1e-9)));
  const step = 2 ** (exponent - 10);
  const steps = size / step;
  const below = Math.floor(steps);
  const rest = steps - below;
  const whole = rest > 0.5 || (rest === 0.5 && below % 2) ? below + 1 : below;
  // the carry goes on into the exponent.
  return sign | (whole >= 1024 ? ((exponent + 14) << 10) + whole : whole);
}

type FloatSize = 2 | 4 | 8;

function readFloat(bytes: Uint8Array, big: boolean) {
  if (bytes.length === 2) return fromHalf(Number(readBits(bytes, big)));
  return bytes.length === 4 ? view(bytes).getFloat32(0, !big) : view(bytes).getFloat64(0, !big);
}

function writeFloat(value: number, size: FloatSize, big: boolean) {
  if (size === 2) return writeBits(BigInt(toHalf(value)), 2, big);
  const bytes = new Uint8Array(size);
  if (size === 4) view(bytes).setFloat32(0, value, !big);
  else view(bytes).setFloat64(0, value, !big);
  return bytes;
}

// as few digits as bring the same bytes back.
function floatText(value: number, size: FloatSize) {
  if (Object.is(value, -0)) return '-0';
  if (size === 8 || !Number.isFinite(value)) return String(value);
  const same = (text: string) => readFloat(writeFloat(Number(text), size, true), true) === value;
  for (let digits = 1; digits < 10; digits++) if (same(value.toPrecision(digits))) return String(Number(value.toPrecision(digits)));
  return String(value);
}

function parseFloatText(text: string, size: FloatSize, big: boolean): Uint8Array | string {
  const word = text.trim();
  const special = /^([+-]?)(?:(inf(?:inity)?)|nan)$/i.exec(word);
  if (!special && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(word)) return 'Enter a number, for example 1.5 or -2e10.';
  const value = special ? (special[2] ? (special[1] === '-' ? -Infinity : Infinity) : NaN) : Number(word);
  return writeFloat(value, size, big);
}

// the years from 0 to 9999. what lies outside is no time.
const [FIRST, LAST] = [-62167219200000, 253402300799999];
const timeText = (ms: number) => ms >= FIRST && ms <= LAST ? new Date(ms).toISOString().replace('T', ' ').replace(/\.000Z$|Z$/, ' UTC') : null;

function parseTime(text: string): number | null {
  const found = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(\.\d{1,3})?)?)?\s*(?:Z|UTC)?$/i.exec(text.trim());
  if (!found) return null;
  const [, year, month, day, hour = '00', minute = '00', second = '00', part = '.000'] = found;
  const ms = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${part.padEnd(4, '0')}Z`);
  // a day that a month does not have would go on into the next one.
  return Number.isNaN(ms) || new Date(ms).getUTCDate() !== Number(day) ? null : ms;
}

const TIME = 'Enter a time in UTC, for example 2024-12-24 18:30:00.';
const SECONDS_1601 = 11644473600;

// a zip entry and the file system of dos: the time, then the date.
function dosTime(bits: number) {
  const [time, date] = [bits & 0xffff, bits >>> 16];
  const [day, month, year] = [date & 31, (date >> 5) & 15, 1980 + (date >> 9)];
  const parts = [time >> 11, (time >> 5) & 63, (time & 31) * 2];
  if (!day || !month || month > 12 || parts[0] > 23 || parts[1] > 59 || parts[2] > 59) return null;
  const ms = Date.UTC(year, month - 1, day, parts[0], parts[1], parts[2]);
  return new Date(ms).getUTCDate() === day ? new Date(ms).toISOString().slice(0, 19).replace('T', ' ') : null;
}

function parseDos(text: string, big: boolean): Uint8Array | string {
  const ms = parseTime(text);
  const date = new Date(ms ?? 0);
  const year = date.getUTCFullYear() - 1980;
  if (ms === null || year < 0 || year > 127) return 'Enter a time from 1980 to 2107, for example 2024-12-24 18:30:00.';
  const day = (year << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  return writeBits((BigInt(day) << 16n) | BigInt(time), 4, big);
}

type Wide = 'utf8' | 'utf16' | 'utf32';

function character(bytes: Uint8Array, at: number, encoding: Wide, big: boolean): { code: number; size: number } | null {
  if (encoding === 'utf32') {
    if (at + 4 > bytes.length) return null;
    return { code: Number(readBits(bytes.subarray(at, at + 4), big)), size: 4 };
  }
  if (encoding === 'utf16') {
    const unit = (from: number) => from + 2 > bytes.length ? -1 : Number(readBits(bytes.subarray(from, from + 2), big));
    const [high, low] = [unit(at), unit(at + 2)];
    if (high < 0) return null;
    if (high >= 0xd800 && high < 0xdc00 && low >= 0xdc00 && low < 0xe000) return { code: ((high - 0xd800) << 10) + (low - 0xdc00) + 0x10000, size: 4 };
    return { code: high, size: 2 };
  }
  const lead = bytes[at];
  if (lead === undefined) return null;
  if (lead < 0x80) return { code: lead, size: 1 };
  const size = lead >= 0xc2 && lead < 0xe0 ? 2 : lead >= 0xe0 && lead < 0xf0 ? 3 : lead >= 0xf0 && lead < 0xf5 ? 4 : 0;
  if (!size || at + size > bytes.length) return null;
  let code = lead & (0x7f >> size);
  for (let i = 1; i < size; i++) {
    if ((bytes[at + i] & 0xc0) !== 0x80) return null;
    code = (code << 6) | (bytes[at + i] & 0x3f);
  }
  return code < [0, 0, 0x80, 0x800, 0x10000][size] ? null : { code, size };
}

// signs that no font has: unassigned or for private use.
const nobodys = /[\p{Cn}\p{Co}]/u;

// up to its zero, or to the first bytes that are no text.
function textFrom(bytes: Uint8Array, encoding: Wide, big: boolean): Pick<ByteValue, 'text' | 'size' | 'start'> {
  let [text, size, count] = ['', 0, 0];
  for (; count < TEXT_SHOWN; count++) {
    const next = character(bytes, size, encoding, big);
    if (!next || next.code > 0x10ffff || (next.code >= 0xd800 && next.code < 0xe000) || next.code < 9 || (next.code > 13 && next.code < 32) || next.code === 127) break;
    const letter = String.fromCodePoint(next.code);
    if (nobodys.test(letter)) break;
    text += letter;
    size += next.size;
  }
  if (!size) return { text: null, size };
  const shown = visibleCharacters(text) + (count === TEXT_SHOWN ? '…' : '');
  // a field would lose line ends, and what is cut off is not in it.
  return { text: shown, size, start: shown === text ? text : '' };
}

export function encodeText(text: string, encoding: Wide, big = false): Uint8Array {
  if (encoding === 'utf8') return new TextEncoder().encode(text);
  if (encoding === 'utf16') {
    const bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) bytes.set(writeBits(BigInt(text.charCodeAt(i)), 2, big), i * 2);
    return bytes;
  }
  const codes = Array.from(text, letter => letter.codePointAt(0)!);
  const bytes = new Uint8Array(codes.length * 4);
  codes.forEach((code, i) => bytes.set(writeBits(BigInt(code), 4, big), i * 4));
  return bytes;
}

// everything that the bytes from the cursor on can be.
export function byteValues(bytes: Uint8Array, big: boolean): ByteValue[] {
  const value = (name: string, size: number, text: (part: Uint8Array) => string | null, parse: ByteValue['parse']): ByteValue => {
    const known = bytes.length >= size ? text(bytes.subarray(0, size)) : null;
    return { name, size: known === null ? 0 : size, text: known, parse };
  };
  const integer = (size: number, signed: boolean) => value((signed ? 'int' : 'uint') + size * 8, size, part => {
    const bits = readBits(part, big);
    return (signed && bits >> BigInt(size * 8 - 1) ? bits - (1n << BigInt(size * 8)) : bits).toString();
  }, text => parseInteger(text, size, signed, big));
  const float = (size: FloatSize) => value('float' + size * 8, size, part => floatText(readFloat(part, big), size), text => parseFloatText(text, size, big));
  const time = (name: string, size: number, toMs: (bits: bigint) => number, fromMs: (ms: number) => bigint) => value(name, size,
    part => timeText(toMs(readBits(part, big))), text => {
      const ms = parseTime(text);
      if (ms === null) return TIME;
      const bits = fromMs(ms);
      const all = 1n << BigInt(size * 8);
      return bits < (size === 8 ? -(all >> 1n) : 0n) || bits >= all ? 'This time does not fit into these bytes.' : writeBits(bits, size, big);
    });
  const text = (name: string, encoding: Wide): ByteValue => ({
    name, ...textFrom(bytes, encoding, big), parse: typed => typed ? encodeText(typed, encoding, big) : 'Enter a text.',
  });
  return [
    value('char', 1, ([byte]) => byte >= 0x20 && byte < 0x7f ? `'${String.fromCharCode(byte)}'` : null, typed => {
      const letter = /^'(.)'$/.exec(typed)?.[1] ?? typed;
      return letter.length === 1 && letter >= ' ' && letter <= '~' ? Uint8Array.of(letter.charCodeAt(0)) : 'Enter one ASCII character.';
    }),
    value('binary', 1, ([byte]) => byte.toString(2).padStart(8, '0'), typed =>
      /^[01]{1,8}$/.test(typed.trim()) ? Uint8Array.of(parseInt(typed.trim(), 2)) : 'Enter up to eight binary digits.'),
    ...[1, 2, 4, 8].flatMap(size => [integer(size, true), integer(size, false)]),
    float(2), float(4), float(8),
    time('time32', 4, bits => Number(bits) * 1000, ms => BigInt(Math.floor(ms / 1000))),
    time('time64', 8, bits => Number(BigInt.asIntN(64, bits)) * 1000, ms => BigInt(Math.floor(ms / 1000))),
    time('filetime', 8, bits => Number(bits / 10000n) - SECONDS_1601 * 1000, ms => (BigInt(ms) + BigInt(SECONDS_1601) * 1000n) * 10000n),
    value('dostime', 4, part => dosTime(Number(readBits(part, big))), typed => parseDos(typed, big)),
    text('utf-8', 'utf8'), text('utf-16', 'utf16'), text('utf-32', 'utf32'),
  ];
}

import { visibleCharacters } from './text';

// encodings rizin does not read but the browser does.
export const decoders = {
  'windows-1252': 'windows-1252, Latin-1', 'windows-1251': 'windows-1251 (Cyrillic)', 'koi8-r': 'KOI8-R (Russian)', shift_jis: 'Shift-JIS (Japanese)',
  'euc-jp': 'EUC-JP (Japanese)', gbk: 'GBK (Chinese)', big5: 'Big5 (Chinese)', 'euc-kr': 'EUC-KR (Korean)',
} as const;
export type Decoder = keyof typeof decoders;

export const DECODED_BYTES = 4096;

export function decoded(bytes: Uint8Array, encoding: Decoder, open: boolean, toZero: boolean) {
  const zero = toZero ? bytes.indexOf(0) : -1;
  const text = new TextDecoder(encoding).decode(zero < 0 ? bytes : bytes.subarray(0, zero), { stream: open && zero < 0 });
  return { text, shown: visibleCharacters(text) };
}

import { expect, test } from 'vitest';
import { decoded, decoders, type Decoder } from '../decoded';
import { pastedHex } from '../text';

test('bytes are read in the encodings that rizin leaves out', () => {
  const samples: [Decoder, string, string][] = [
    ['shift_jis', '93fa967b8cea', '日本語'], ['euc-jp', 'c6fccbdcb8ec', '日本語'], ['gbk', 'd6d0cec4', '中文'], ['big5', 'a4a4a4e5', '中文'],
    ['euc-kr', 'c7d1b1db', '한글'], ['windows-1251', 'cff0e8e2e5f2', 'Привет'], ['koi8-r', 'f0d2c9d7c5d4', 'Привет'], ['windows-1252', '5072ea742080', 'Prêt €'],
  ];
  expect(samples.map(([encoding]) => encoding).sort()).toEqual(Object.keys(decoders).sort());
  // node 20 decodes windows-1252 as latin-1, unlike browsers.
  const euro = new TextDecoder('windows-1252').decode(Uint8Array.of(0x80));
  for (const [encoding, hex, text] of samples) expect(decoded(pastedHex(hex)!, encoding, false, true).text).toBe(text.replace('€', euro));
});

test('a text without a selection ends at its zero, and half a character is not shown as a broken one', () => {
  const bytes = pastedHex('93fa 00 967b 8c')!;
  expect(decoded(bytes, 'shift_jis', true, true).shown).toBe('日');
  expect(decoded(bytes, 'shift_jis', true, false).shown).toBe('日\\u{0}本');
  expect(decoded(bytes, 'shift_jis', false, false).text).toBe('日\0本\ufffd');
});

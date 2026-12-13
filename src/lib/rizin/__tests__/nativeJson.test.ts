import { expect, it } from 'vitest';
import { formatAddress } from '../../utils/format';
import { parseNativeJson } from '../nativeJson';
import { toNumber } from '../analysisModel';

it('keeps wide integer literals exact and does not change text or floating point tokens', () => {
  const values = parseNativeJson('[0,9007199254740991,9007199254740993,18446744073709551615,"文字 9007199254740993",1234567890123456e-10]');
  expect(values).toEqual([0, Number.MAX_SAFE_INTEGER, '9007199254740993', '18446744073709551615', '文字 9007199254740993', 1234567890123456e-10]);
  expect(formatAddress(values[2])).toBe('0x0020000000000001');
  expect(formatAddress(values[3])).toBe('—');
  expect(toNumber(values[2])).toBeNull();
  expect(toNumber('0x123junk')).toBeNull();
  expect(toNumber('0x0')).toBe(0);
  expect(() => parseNativeJson('[01234567890123456789]')).toThrow();
});

it('leaves digits inside of strings alone, whatever stands around them', () => {
  const wide = '18446744073709551615';
  const texts = [`:${wide},`, `"key":${wide}`, `\\":${wide},`, `[${wide}]`, `, ${wide} ,`, `a\\`, wide];
  const rows = texts.map((string, i) => `{"string":${JSON.stringify(string)},"vaddr":${wide},${JSON.stringify(string)}:[-9223372036854775808,${i}, ${wide}]}`);
  expect(parseNativeJson(`[${rows.join(',\n')}]`)).toEqual(texts.map((string, i) => ({ string, vaddr: wide, [string]: ['-9223372036854775808', i, wide] })));
  expect(parseNativeJson(wide)).toBe(wide);
  expect(parseNativeJson('[0.00012345678901234567,12345678901234567.5]')).toEqual([Number('0.00012345678901234567'), Number('12345678901234567.5')]);
});

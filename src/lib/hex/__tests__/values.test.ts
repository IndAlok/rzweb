import { expect, test } from 'vitest';
import { byteValues, encodeText } from '../values';

const bytesOf = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], byte => parseInt(byte, 16));
const hexOf = (bytes: Uint8Array | string) => typeof bytes === 'string' ? bytes : Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const shown = (hex: string, big = false) => Object.fromEntries(byteValues(bytesOf(hex), big).map(({ name, text }) => [name, text]));
const parse = (name: string, text: string, big = false) => hexOf(byteValues(new Uint8Array(8), big).find(value => value.name === name)!.parse(text));

test('numbers in both byte orders', () => {
  expect(shown('fe ff ff ff 00 00 00 80'.replace(/ /g, ''))).toMatchObject({
    int8: '-2', uint8: '254', int16: '-2', uint16: '65534', int32: '-2', uint32: '4294967294', int64: '-9223372032559808514', uint64: '9223372041149743102',
    binary: '11111110', char: null,
  });
  expect(shown('fe000000000000ff', true)).toMatchObject({ int16: '-512', uint32: '4261412864', uint64: '18302628885633695999' });
});

test('floats show as few digits as they need', () => {
  expect(shown('0000003f')).toMatchObject({ float32: '0.5', float16: '0' });
  expect(shown('cdcccc3d')).toMatchObject({ float32: '0.1' });
  expect(shown('182d4454fb210940')).toMatchObject({ float64: '3.141592653589793' });
  expect(shown('0000c07f')).toMatchObject({ float32: 'NaN' });
  expect(shown('00000080')).toMatchObject({ float32: '-0' });
  expect(shown('807f', true)).toMatchObject({ float16: '-0.00000757' });
  expect(shown('ffff7f7f')).toMatchObject({ float32: '3.4028235e+38' });
});

test('a half float is read and written without a loss', () => {
  const wrong: string[] = [];
  for (let bits = 0; bits < 65536; bits += 13) {
    const hex = bits.toString(16).padStart(4, '0');
    const value = byteValues(bytesOf(hex), true).find(({ name }) => name === 'float16')!;
    if (value.text === 'NaN') continue;
    if (hexOf(value.parse(value.text!)) !== hex) wrong.push(hex + ' ' + value.text);
  }
  expect(wrong).toEqual([]);
  // between two steps the even one wins, and what is too large is infinite.
  expect([1.00048828125, 1.00146484375, 65519, 65520, 1e-9, -1e9].map(value => parse('float16', String(value), true)))
    .toEqual(['3c00', '3c02', '7bff', '7c00', '0000', 'fc00']);
});

test('times are in utc', () => {
  expect(shown('00f15365')).toMatchObject({ time32: '2023-11-14 22:13:20 UTC' });
  expect(shown('ffffffffffffffff')).toMatchObject({ time32: '2106-02-07 06:28:15 UTC', time64: '1969-12-31 23:59:59 UTC', filetime: null });
  expect(shown('0080 3ed5 deb1 9d01'.replace(/ /g, ''))).toMatchObject({ filetime: '1970-01-01 00:00:00 UTC' });
  expect(shown('c09b9859')).toMatchObject({ dostime: '2024-12-24 19:30:00' });
  expect(shown('00000000')).toMatchObject({ dostime: null, time32: '1970-01-01 00:00:00 UTC' });
});

test('texts end with their zero and show what nobody would see', () => {
  expect(shown('48c3a90a00ff')).toMatchObject({ char: "'H'", 'utf-8': 'Hé\\n' });
  expect(shown('48006900 3dd800de 0000'.replace(/ /g, ''))).toMatchObject({ 'utf-16': 'Hi😀' });
  expect(shown('0048 0069'.replace(/ /g, ''), true)).toMatchObject({ 'utf-16': 'Hi' });
  expect(shown('41000000 42000000 00000000'.replace(/ /g, ''))).toMatchObject({ 'utf-32': 'AB' });
  // half a character, one that is too long and a lone surrogate.
  // unassigned, and for private use.
  expect([shown('7803')['utf-16'], shown('48007803')['utf-16'], shown('00e0')['utf-16'], shown('ee8080')['utf-8'], shown('00000f00')['utf-32']]).toEqual([null, 'H', null, null, null]);
  expect([shown('c3')['utf-8'], shown('c080')['utf-8'], shown('00d8')['utf-16'], shown('ffffff7f')['utf-32']]).toEqual([null, null, null, null]);
  expect(shown('61'.repeat(200))['utf-8']).toBe('a'.repeat(80) + '…');
});

test('says nothing about bytes that are not there', () => {
  expect(shown('01')).toMatchObject({ uint8: '1', uint16: null, uint32: null, uint64: null, float32: null, time32: null });
  expect(Object.values(shown('')).every(text => text === null)).toBe(true);
  expect(byteValues(bytesOf('0102'), false).map(({ name, size }) => [name, size]).filter(([, size]) => size)).toEqual(
    [['binary', 1], ['int8', 1], ['uint8', 1], ['int16', 2], ['uint16', 2], ['float16', 2], ['utf-16', 2]]);
});

test('a typed value becomes bytes in the order that is shown', () => {
  expect([parse('uint16', '0x1234'), parse('uint16', '0x1234', true), parse('int32', '-2'), parse('uint8', '0b101'), parse('int8', '0xff'), parse('uint64', '18_446_744_073_709_551_615')])
    .toEqual(['3412', '1234', 'feffffff', '05', 'ff', 'ffffffffffffffff']);
  expect([parse('int8', '128'), parse('int8', '-129'), parse('uint8', '256'), parse('uint8', '-1'), parse('uint8', '0x100')].map(text => text.replace(/\D+/, '').slice(0, 1)))
    .toEqual(['1', '1', '0', '0', '0']);
  expect(parse('uint8', 'twelve')).toMatch(/whole number/);
  expect([parse('float32', '0.1'), parse('float64', '-2e10', true), parse('float32', '-inf'), parse('float32', 'nan')]).toEqual(['cdcccc3d', 'c212a05f20000000', '000080ff', '0000c07f']);
  expect(parse('float32', '1,5')).toMatch(/number/);
  expect([parse('char', 'A'), parse('char', "'B'"), parse('binary', '101')]).toEqual(['41', '42', '05']);
  expect(parse('char', 'AB')).toMatch(/one ASCII/);
  expect([parse('time32', '2023-11-14 22:13:20 UTC'), parse('time32', '2023-11-14'), parse('time64', '1969-12-31T23:59:59Z')]).toEqual(['00f15365', '80b85265', 'ffffffffffffffff']);
  expect(parse('filetime', '1970-01-01 00:00:00 UTC')).toBe('00803ed5deb19d01');
  expect(parse('dostime', '2024-12-24 19:30:00')).toBe('c09b9859');
  expect([parse('time32', '2023-02-30'), parse('time32', 'yesterday')].every(text => /Enter a time/.test(text))).toBe(true);
  expect(parse('time32', '1960-01-01')).toMatch(/does not fit/);
  expect([parse('utf-8', 'é'), parse('utf-16', 'é'), parse('utf-16', 'é', true), parse('utf-32', '😀')]).toEqual(['c3a9', 'e900', '00e9', '00f60100']);
});

test('a field does not start with a text that it would change', () => {
  const start = (hex: string) => byteValues(bytesOf(hex), false).find(({ name }) => name === 'utf-8')!.start;
  expect([start('4869'), start('480a69'), start('61'.repeat(200))]).toEqual(['Hi', '', '']);
  expect(hexOf(encodeText('a😀', 'utf16', true))).toBe('0061d83dde00');
});

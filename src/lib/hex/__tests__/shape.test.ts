import { expect, test } from 'vitest';
import { byteAt, columnAt, hexShape, partAt } from '../shape';

const libz = 125376;

test('the room decides on the columns', () => {
  const columns = (room: number) => hexShape({ size: libz, room, choice: 0, text: true }).columns;
  expect([30, 42, 43, 75, 76, 130, 161, 162, 400].map(columns)).toEqual([4, 4, 8, 8, 16, 16, 16, 32, 32]);
  expect(hexShape({ size: libz, room: 30, choice: 32, text: true }).columns).toBe(32);
});

test('everything stands on whole characters behind the edge, with a gap after eight bytes', () => {
  const shape = hexShape({ size: libz, room: 100, choice: 0, text: true });
  expect(shape).toEqual({ columns: 16, digits: 8, cell: 3, bytesAt: 11.5, textAt: 61.5, namesAt: 79.5, width: 78.25 });
  expect([0, 7, 8, 15].map(column => byteAt(shape, column))).toEqual([11.5, 32.5, 36.5, 57.5]);
  expect(hexShape({ size: libz, room: 100, choice: 0, text: false })).toMatchObject({ textAt: null, namesAt: 61.5 });
});

test('an offset has the digits that the file needs, and eight where the names have room', () => {
  const digits = (size: number, room = 100, small = false) => hexShape({ size, room, choice: 0, text: true, small }).digits;
  expect([0, 1, libz, 2 ** 32, 2 ** 32 + 1].map(size => digits(size))).toEqual([8, 8, 8, 8, 9]);
  expect([0, 1, 65537, libz, 2 ** 32 + 1].map(size => digits(size, 85))).toEqual([4, 4, 5, 5, 9]);
  expect([0, 1, 65537, libz, 2 ** 32 + 1].map(size => digits(size, 100, true))).toEqual([4, 4, 5, 5, 9]);
});

test('a finger gets wide bytes: eight on a phone, four at 320 pixels', () => {
  // what the view passes for characters of 7.8 pixels.
  const phone = (width: number, text: boolean | 'spare') => hexShape({
    size: libz, room: Math.floor(width / 7.8), choice: 0, text, small: true, finger: { least: (text === true ? 24 : 34) / 7.8, most: 40 / 7.8 },
  });
  for (const width of [344, 360, 375, 390, 412, 430]) for (const text of [true, false, 'spare'] as const) {
    const shape = phone(width, text);
    expect(shape.columns).toBe(8);
    expect(shape.cell * 7.8).toBeGreaterThanOrEqual(text === true ? 24 : 34);
    expect((shape.namesAt - 2) * 7.8).toBeLessThanOrEqual(width);
  }
  expect([true, false, 'spare'].map(text => phone(320, text as boolean).columns)).toEqual([4, 4, 4]);
  expect(phone(690, true).cell * 7.8).toBeLessThanOrEqual(40.01);
  // without being asked, the text shows where it takes nothing from the bytes.
  expect([320, 360, 390, 430].map(width => phone(width, 'spare').textAt !== null)).toEqual([true, false, false, true]);
  expect([phone(390, true).textAt, phone(430, false).textAt].map(at => at !== null)).toEqual([true, false]);
});

test('a point finds the byte below it in both parts', () => {
  for (const [choice, finger] of [[8], [16], [32], [16, { least: 4.1, most: 5 }]] as const) {
    const shape = hexShape({ size: libz, room: 200, choice, text: true, finger });
    for (let column = 0; column < shape.columns; column++) {
      const left = byteAt(shape, column);
      expect([left, left + 1.9].map(x => columnAt(shape, x, 'bytes'))).toEqual([column, column]);
      expect([0.1, 0.9].map(x => columnAt(shape, shape.textAt! + column + x, 'text'))).toEqual([column, column]);
      expect([partAt(shape, left + 1), partAt(shape, shape.textAt! + column)]).toEqual(['bytes', 'text']);
    }
    // a drag that left its part stays at the end of the row.
    expect([-50, 0, 500].map(x => columnAt(shape, x, 'bytes'))).toEqual([0, 0, shape.columns - 1]);
    expect([-50, 0, 500].map(x => columnAt(shape, x, 'text'))).toEqual([0, 0, shape.columns - 1]);
  }
  const shape = hexShape({ size: libz, room: 100, choice: 0, text: true });
  expect([0, 9, 11, 60, 62, 80].map(x => partAt(shape, x))).toEqual(['offset', 'offset', 'bytes', 'bytes', 'text', 'names']);
});

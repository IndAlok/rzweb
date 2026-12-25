import { expect, it } from 'vitest';
import { readElfNotes } from '../../../../mcp/src/elfNotes';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { fixture, fixtures } from './engine';

const notesOf = (data: Uint8Array) => readElfNotes(FileBytes.of(data));

const text = (value: string) => new TextEncoder().encode(value);
const words = (little: boolean, ...values: number[]) => {
  const view = new DataView(new ArrayBuffer(4 * values.length));
  values.forEach((value, i) => view.setUint32(4 * i, value, little));
  return new Uint8Array(view.buffer);
};

type Note = [owner: string, type: number, bytes: Uint8Array];
interface Shape { little: boolean; wide: boolean; align?: number; segment?: boolean }

// an elf header, one part with these notes and the entry that points to it.
function elf(notes: Note[], { little, wide, align = 4, segment = false }: Shape) {
  const start = wide ? 64 : 52;
  const part: number[] = [];
  const pad = () => { while (part.length % align) part.push(0); };
  for (const [owner, type, bytes] of notes) {
    part.push(...words(little, owner.length + 1, bytes.length, type), ...text(owner), 0);
    pad();
    part.push(...bytes);
    pad();
  }
  const size = segment ? (wide ? 56 : 32) : (wide ? 64 : 40);
  const table = start + Math.ceil(part.length / 8) * 8;
  const data = new Uint8Array(table + 2 * size);
  const view = new DataView(data.buffer);
  const word = (at: number, value: number) => wide ? view.setBigUint64(at, BigInt(value), little) : view.setUint32(at, value, little);
  data.set([0x7f, 0x45, 0x4c, 0x46, wide ? 2 : 1, little ? 1 : 2, 1]);
  data.set(part, start);
  if (segment) {
    word(wide ? 32 : 28, table);
    view.setUint16(wide ? 54 : 42, size, little);
    view.setUint16(wide ? 56 : 44, 2, little);
    const row = table + size;
    view.setUint32(row, 4, little);
    word(row + (wide ? 8 : 4), start);
    word(row + (wide ? 32 : 16), part.length);
    word(row + (wide ? 48 : 28), align);
  } else {
    word(wide ? 40 : 32, table);
    view.setUint16(wide ? 58 : 46, size, little);
    view.setUint16(wide ? 60 : 48, 2, little);
    const row = table + size;
    view.setUint32(row + 4, 7, little);
    word(row + (wide ? 24 : 16), start);
    word(row + (wide ? 32 : 20), part.length);
    word(row + (wide ? 48 : 32), align);
  }
  return data;
}

it.skipIf(!fixtures)('reads the notes that readelf prints', () => {
  expect(notesOf(fixture('debug-pie'))).toEqual({ notes: [
    { owner: 'GNU', type: 'Properties', size: 16 },
    { owner: 'GNU', type: 'Build ID', size: 20, value: 'aca988d1a633d8c0ae4d85763de9e06765aaedb9' },
    { owner: 'GNU', type: 'ABI tag', size: 16, value: 'Linux 3.2.0' },
  ] });
  expect(notesOf(fixture('high.elf'))).toEqual({ notes: [] });
  expect(notesOf(fixture('pe64.exe'))).toBeNull();
});

it('reads notes of either byte order, width and alignment, from sections and from segments', () => {
  for (const little of [true, false]) for (const wide of [true, false]) for (const align of [4, 8]) for (const segment of [true, false]) {
    const shape = { little, wide, align, segment };
    const notes: Note[] = [
      ['GNU', 1, words(little, 0, 6, 1, 0)],
      ['Go', 4, text('abc/é\0')],
      ['GNU', 3, Uint8Array.of(0, 255, 16)],
      ['FDO', 0xcafe1a7e, text('{"name":"tool"}\0\0')],
      ['Odd name', 77, words(little, 1, 2)],
      ['GNU', 5, new Uint8Array(0)],
    ];
    expect(notesOf(elf(notes, shape)), JSON.stringify(shape)).toEqual({ notes: [
      { owner: 'GNU', type: 'ABI tag', size: 16, value: 'Linux 6.1.0' },
      { owner: 'Go', type: 'Build ID', size: 7, value: 'abc/é' },
      { owner: 'GNU', type: 'Build ID', size: 3, value: '00ff10' },
      { owner: 'FDO', type: 'Package', size: 17, value: '{"name":"tool"}' },
      { owner: 'Odd name', type: '0x4d', size: 8 },
      { owner: 'GNU', type: 'Properties', size: 0 },
    ] });
  }
});

it('lists the notes in front of a damaged one and says what is wrong', () => {
  const shape = { little: true, wide: true };
  const good: Note = ['GNU', 3, Uint8Array.of(1, 2, 3, 4)];
  const cut = elf([good, ['GNU', 1, words(true, 0, 3, 2, 0)]], shape);
  // the size of the second note.
  new DataView(cut.buffer).setUint32(64 + 20 + 4, 4096, true);
  expect(notesOf(cut)).toEqual({
    notes: [{ owner: 'GNU', type: 'Build ID', size: 4, value: '01020304' }], problem: 'The note at 0x54 is cut off.',
  });
  const lost = elf([good], shape);
  new DataView(lost.buffer).setBigUint64(40, 1n << 40n, true);
  expect(notesOf(lost)?.notes).toEqual([]);
  expect(notesOf(lost)?.problem).toMatch(/section/);
  expect(notesOf(Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 9))?.problem).toMatch(/ELF/);
  for (const nothing of [new Uint8Array(0), text('plain')]) expect(notesOf(nothing)).toBeNull();
  // empty notes without an end.
  const { notes, problem } = notesOf(elf(Array.from({ length: 1200 }, () => ['', 0, new Uint8Array(0)] as Note), shape))!;
  expect([notes.length, problem]).toEqual([1000, 'Only the first 1,000 notes are listed.']);
});

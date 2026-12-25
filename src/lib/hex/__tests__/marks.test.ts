import { expect, test } from 'vitest';
import { runNow } from '@/lib/idle';
import { byteMarks, unitAt } from '../marks';
import { spansIn } from '../spans';

const offsetOf = (address: string | number) => Number(address) >= 0x2000 && Number(address) < 0x2100 ? Number(address) - 0x1000 : null;
const marks = runNow(byteMarks([
  { offset: '0x2010', type: 'Cs', name: 'text', enc: 'ascii', size: 5 },
  { offset: '0x2004', type: 'Cd', name: '', size: 4 },
  { offset: '0x9000', type: 'Cd', name: '', size: 4 },
  { offset: '0x20f8', type: 'Cf', name: 'record', size: 64 },
  { offset: '0x2080', type: 'Cd', name: '', size: 129 },
], [{ address: '0x2010' }, { address: '0x7000' }], offsetOf));

test('marks lie where their bytes are in the file, bookmarks above the rest', () => {
  expect(spansIn(marks, 0, 0x2000)).toEqual([
    { from: 0x1004, to: 0x1008, kind: 'data' },
    { from: 0x1010, to: 0x1015, kind: 'text' },
    { from: 0x1010, to: 0x1011, kind: 'bookmark' },
    { from: 0x1080, to: 0x1101, kind: 'data' },
    { from: 0x10f8, to: 0x1138, kind: 'record', name: 'record' },
  ]);
});

test('a finger takes the marked bytes, or four of them, and nothing behind the end', () => {
  const taken = (offset: number, size = 0x1100) => { const { from, to } = unitAt(marks, offset, size); return [from, to]; };
  expect([taken(0x1012), taken(0x1010), taken(0x1006), taken(0x100a), taken(0x10fa), taken(0x1041, 0x1042), taken(0x1085)])
    .toEqual([[0x1010, 0x1015], [0x1010, 0x1015], [0x1004, 0x1008], [0x1008, 0x100c], [0x10f8, 0x1100], [0x1040, 0x1042], [0x1084, 0x1088]]);
});

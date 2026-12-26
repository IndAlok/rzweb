import { expect, it } from 'vitest';
import type { RzDisasmLine } from '@/types/rizin';
import { listingRows } from '../listingRows';
import { listingText, searchedText } from '../listingText';

const line = (offset: number, disasm: string, bytes: string, comment?: string): RzDisasmLine =>
  ({ offset, size: bytes.length / 2, disasm, bytes, type: 'mov', refs: [], xrefs: [], flags: [], comment });
const lines = [line(0x1139, 'push rbp', '55'), line(0x113a, 'mov rbp, rsp', '4889e5', 'the frame\nof main'), line(0x113d, '(struct pad padded)\n0x40 : at.x = 3', '03000000')];

it('writes rows with their addresses, bytes, names and comments', () => {
  const names = (row: RzDisasmLine) => row === lines[0] ? ['main'] : [];
  expect(listingText(lines, 'rows', names)).toBe([
    'main:',
    '0x00001139  push rbp',
    '0x0000113a  mov rbp, rsp  ; the frame',
    '            ; of main',
    '0x0000113d  (struct pad padded)',
    '            0x40 : at.x = 3',
  ].join('\n'));
  expect(listingText(lines.slice(0, 2), 'rows', names, row => row === lines[1] ? 'main.c:4' : undefined)).toBe([
    'main:', '0x00001139  push rbp', '; main.c:4', '0x0000113a  mov rbp, rsp  ; the frame', '            ; of main'].join('\n'));
  expect(listingText(lines.slice(0, 2), 'bytes').split('\n')).toEqual([
    '0x00001139  55      push rbp', '0x0000113a  4889e5  mov rbp, rsp  ; the frame', '                    ; of main']);
  expect(listingText(lines.slice(0, 2), 'instructions', names)).toBe('push rbp\nmov rbp, rsp');
});

it('shows characters that would change a terminal, and does not pad for the bytes of a long string', () => {
  const text = listingText([line(1, 'nop', '90', 'a\u001b[31mb'), line(2, '.string "x"', '78'.repeat(40))], 'bytes');
  expect(text).not.toContain('\u001b');
  expect(text.split('\n')[0]).toMatch(/^0x00000001 {2}90 {2}nop/);
});

it('copies more lines than a call takes arguments', () => {
  const text = listingText(Array(200_000).fill(line(1, 'nop', '90')), 'rows');
  expect(text).toHaveLength(200_000 * '0x00000001  nop\n'.length - 1);
});

it('is searched in all that a row shows, and a second line at an address belongs to the first', () => {
  const rows = [{ ...line(0x1139, 'mov  EAX, 0x2040', 'b840200000', 'First\nSecond'), flags: ['here'], refs: [{ addr: 0x2040, type: 'DATA' }], xrefs: [{ addr: 0x1000, type: 'CALL' }] }, line(0x113e, 'ret', 'c3'), line(0x113e, 'again', '')];
  const known = { names: new Map(), strings: new Map([[0x2040, 'Hello']]) };
  const texts = searchedText(rows, listingRows(rows, new Map()), known, true);
  for (const text of ['here:', '0x1000', '0x00001139', '0x1139', 'b840200000', 'mov eax, 0x2040', 'first', 'second', 'hello']) expect(texts[0]).toContain(text);
  expect(texts[0]).not.toContain('first second');
  expect(texts[1]).toContain('again');
  expect(texts[2]).toBe('');
  expect(searchedText(rows, listingRows(rows, new Map()), known, false)[0]).not.toContain('b840200000');
});

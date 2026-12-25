import { expect, it } from 'vitest';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import { addressValue } from '../analysisModel';
import { follow, functionChanges, leadsTo, listingFor, listingLine, needsOwner, readGraph, readListing, rowAt, rowsByAddress } from '../listing';
import { fixture, startSession, withEngine } from './engine';

const functions = [
  { offset: 0x1000, size: 0x20, name: 'first' },
  { offset: '0xffff800000001000', size: 0x20, name: 'high' },
] as unknown as RzFunction[];
const whole = { address: 0x1000, linear: false };
const lines = [{ offset: 0x1000, size: 1 }, { offset: 0x1001, size: 3 }] as RzDisasmLine[];

it('opens a function at its start and leaves other addresses to the engine', () => {
  expect(follow(0x1000, functions)).toEqual(whole);
  expect(follow(addressValue('0xffff800000001000')!, functions)).toEqual({ address: addressValue('0xffff800000001000'), linear: false });
  // the range of a function can hold another one.
  expect(follow(0x101f, functions)).toEqual({ address: 0x101f });
  expect(follow(0x1020, functions)).toEqual({ address: 0x1020 });
});

it('finds the row that holds an address', () => {
  const high = addressValue('0xffff800000001000')!;
  const rows = [
    { offset: 0x1000, size: 1 }, { offset: 0x1001, size: 3 }, { offset: 0x1001, size: 1 }, { offset: 0x2000, size: 8 }, { offset: high, size: 4 },
  ] as RzDisasmLine[];
  const at = (address: number | string) => rowAt(rows, address);
  expect([0x1000, 0x1001, 0x1003, 0x1004, 0x2007, 0x2008, 0xfff].map(at)).toEqual([0, 1, 1, -1, 3, -1, -1]);
  expect([high, addressValue('0xffff800000001003')!, addressValue('0xffff800000001004')!].map(at)).toEqual([4, 4, -1]);
  // two rows with one address, and the first one stands for it.
  expect(rowsByAddress(rows).get(0x1001)).toBe(1);
  expect(rowsByAddress(rows)).toBe(rowsByAddress(rows));
  expect(rowAt([], 0x1000)).toBe(-1);
});

it('stays on the code on screen when the address is part of it', () => {
  const page = { address: 0xff0, linear: true };
  expect(follow(0x1001, functions, page, lines)).toBe(page);
  // a jump to the start of a function opens all of it.
  expect(follow(0x1000, functions, page, lines)).toEqual(whole);
  expect(follow(0x1000, functions, whole, lines)).toBe(whole);
  expect(follow(0x1010, functions, page, lines)).toEqual({ address: 0x1010 });
});

it('opens what the engine names, or a page of instructions outside of functions', () => {
  const open = { address: 0x1010 };
  expect(needsOwner('disasm', open)).toBe(true);
  expect(listingFor('disasm', open, 0x1010, functions)).toBe(open);
  expect(listingFor('disasm', open, 0x1010, functions, true, 0x1000)).toEqual(whole);
  expect(listingFor('disasm', open, 0x1010, functions, true, null)).toEqual({ address: 0x1010, linear: true });
  // the list can be older than the answer.
  expect(listingFor('disasm', open, 0x1010, [], true, 0x1000)).toEqual({ address: 0x1010, linear: true });
});

it('keeps what a view shows until its function is gone', () => {
  expect(needsOwner('graph', whole)).toBe(false);
  expect(listingFor('disasm', whole, 0x1001, functions)).toBe(whole);
  expect(listingFor('disasm', whole, 0x1001, [])).toEqual({ address: 0x1001 });
  expect(listingFor('strings', whole, 0x1001, [])).toEqual({ address: 0x1001 });
  // an unreadable function list says nothing about one of them.
  expect(listingFor('disasm', whole, 0x1001, [], false)).toBe(whole);
});

it('gives the graph a whole function and the listing a page to start with', () => {
  const page = { address: 0x1001, linear: true };
  expect(needsOwner('disasm', null)).toBe(false);
  expect(listingFor('disasm', null, 0x1001, functions)).toEqual(page);
  expect(listingFor('strings', null, 0x1001, functions)).toBeNull();
  expect(needsOwner('disasm', page)).toBe(false);
  for (const shown of [null, page]) {
    expect(needsOwner('graph', shown)).toBe(true);
    expect(listingFor('graph', shown, 0x1001, functions)).toBe(shown);
    expect(listingFor('graph', shown, 0x1001, functions, true, 0x1000)).toEqual(whole);
    expect(listingFor('graph', shown, 0x1001, functions, true, null)).toBe(shown);
  }
});

it('finds the line of a function listing that an instruction belongs to', () => {
  // a decompiler gives several lines one address, some none, and keeps no order.
  const lines = [null, '0x1000', '0x1000', '0x1010', null, '0x1004', '0xffff800000001000'];
  expect(listingLine(lines, 0x1000)).toBe(1);
  expect(listingLine(lines, 0x1003)).toBe(1);
  expect(listingLine(lines, 0x100f)).toBe(5);
  expect(listingLine(lines, 0x1010)).toBe(3);
  expect(listingLine(lines, addressValue('0xffff800000001004')!)).toBe(6);
  expect(listingLine(lines, 0xfff)).toBe(-1);
  expect(listingLine([null], 0x1000)).toBe(-1);
});

it('leads from a pointer in data to its target', () => {
  const op = (disasm: string, known: { addr: number; type: string }[] = []) => ({ offset: 0x404020, size: 8, type: 'data', disasm, xrefs_from: known });
  const refs = (...disasm: ReturnType<typeof op>[]) => readListing({ disasm, updatedAt: 0 }).lines.map(line => line.refs);
  expect(refs(op('.qword 0x0000000000402012 ; str.north'))).toEqual([[{ addr: 0x402012, type: 'DATA' }]]);
  expect(refs(op('.qword 0x0000000000402012 ; str.north', [{ addr: 0x402012, type: 'STRN' }]))).toEqual([[{ addr: 0x402012, type: 'STRN' }]]);
  // a number, a null pointer, a text and code.
  expect(refs(op('.dword 0x0000002a'), op('.qword 0x0000000000000000 ; segment.ehdr'), op('.string "0x10 ; a" ; len=9'), { ...op('.word 0x1000 ; a'), type: 'mov' })).toEqual([[], [], [], []]);
});

it('leads to the jump, the data and the other way of a condition', () => {
  const line = (more: Partial<RzDisasmLine>) => leadsTo({ offset: 0x1000, size: 2, refs: [], ...more } as RzDisasmLine);
  const data = [{ addr: 0x3000, type: 'DATA' }, { addr: 0x2000, type: 'CODE' }];
  expect(line({ jump: 0x2000, refs: data, fail: 0x4000 })).toEqual([0x2000, 0x3000, 0x4000]);
  // the next line needs no link.
  expect(line({ jump: 0x2000, fail: 0x1002 })).toEqual([0x2000]);
  expect(line({})).toEqual([]);
});

it('marks the rows where another function starts, or none', () => {
  // data does not say.
  const owners = [undefined, null, 0x10, 0x10, undefined, 0x10, null, 0x20, undefined, 0x10];
  const rows = owners.map(fn => ({ fn })) as RzDisasmLine[];
  expect([...functionChanges(rows)]).toEqual([[2, 0x10], [6, null], [7, 0x20], [9, 0x10]]);
});

withEngine('reads the instructions, comments and graph the engine reports', async () => {
  const session = await startSession();
  await session.open({ name: 'tiny', data: fixture('tiny') }, { deferAnalysis: true });
  await session.startAnalysisJob();
  const start = (name: string) => session.listFunctions().items.find(fn => fn.name.endsWith(name))!.addr;
  const main = start('main');
  await session.editAnnotation({ kind: 'comment', address: main, value: 'start here\nsecond line' });
  const detail = await session.getFunctionDetails(main);
  const listing = readListing(detail);
  expect(listing.lines[0]).toMatchObject({ offset: main, disasm: 'push rbp', comment: 'start here\nsecond line' });
  const call = listing.lines.find(line => line.type === 'call')!;
  expect(call.disasm).toMatch(/inc$/);
  expect(call.jump).toBe(start('inc'));
  // the graph takes longer, so it is read when a view shows it.
  expect(detail.graph).toBeUndefined();
  const drawn = await session.getFunctionDetails(main, false, true);
  expect(drawn.disasm).toBe(detail.disasm);
  expect(readGraph(drawn).nodes).toHaveLength(1);
  expect((await session.getFunctionDetails(main)).graph).toBe(drawn.graph);
  expect(listing.message).toBeUndefined();
  const second = listing.lines[1].offset;
  const page = readListing(await session.getFunctionDetails(second, true));
  expect(page.lines[0]).toEqual(listing.lines[1]);
  const last = page.lines[page.lines.length - 1];
  expect(Number(page.next)).toBeGreaterThanOrEqual(Number(last.offset) + last.size);
  expect(BigInt(page.previous!)).toBeLessThan(BigInt(second));
  await session.close();
});

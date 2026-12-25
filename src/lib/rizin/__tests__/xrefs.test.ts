import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import axtj from '../__fixtures__/axtj-helloworld.json';
import axfj from '../__fixtures__/axfj-main.json';
import afxj from '../__fixtures__/afxj-main.json';
import aflj from '../__fixtures__/aflj-mini.json';
import {
  assembleFunctionXrefs,
  assembleInstructionXrefs,
  enrichXrefNames,
  parseXrefList,
  queryXrefs,
  readXrefSites,
  xrefsFromFunctionRecord,
} from '../xrefs';
import { findFunctionAt, ownerNames } from '../analysisModel';
import { parseNativeJson } from '../nativeJson';
import { parity, reference, startSession } from './engine';

const MAIN = 4198400;

describe('xref parsers', () => {
  it('parses official axtj {from,to,type} items', () => {
    const items = parseXrefList(axtj);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ from: 134513350, to: 134518428, type: 'CODE' });
  });

  it('treats axtj as incoming and axfj as outgoing at an instruction', () => {
    const result = assembleInstructionXrefs(axtj, axfj, MAIN);
    expect(result.source).toBe('instruction');
    expect(result.to[0]?.addr).toBe(134513350);
    expect(result.from.map((entry) => entry.addr)).toEqual([4198600, 4210688]);
    expect(result.from[0]?.opcode).toBe('call sym.imp.puts');
  });

  it('splits afxj by whether from/to sits inside the function', () => {
    const fn = findFunctionAt(MAIN, aflj);
    const result = assembleFunctionXrefs(afxj, MAIN, fn);
    expect(result.source).toBe('afx');
    expect(result.to.map((entry) => entry.addr)).toEqual([4198304]);
    expect(result.from.map((entry) => entry.addr)).toEqual([4198600]);
  });

  it('builds function xrefs from aflj callrefs/codexrefs', () => {
    const fn = findFunctionAt(MAIN, aflj);
    expect(fn?.name).toBe('main');
    const result = xrefsFromFunctionRecord(fn!, MAIN);
    expect(result?.source).toBe('aflj');
    expect(result?.to.map((entry) => entry.addr)).toEqual([4198304]);
    expect(result?.from.map((entry) => entry.addr)).toEqual([4198600, 4210688]);
  });

  it('enriches missing names from the function list', () => {
    const result = enrichXrefNames(
      { to: [{ addr: 4198304, type: 'CALL' }], from: [{ addr: 4198600, type: 'CALL' }], source: 'aflj' },
      () => aflj.map(fn => '0x' + fn.offset.toString(16) + ' ' + fn.name).join('\n')
    );
    expect(result.to[0]?.name).toBe('entry0');
    expect(result.from[0]?.name).toBe('sym.imp.puts');
  });

  it('finds a function by an interior instruction address', () => {
    expect(findFunctionAt(4198416, aflj)?.name).toBe('main');
  });
});

it('keeps the directions and call sites of 0.9.1 references', () => {
  const refs = xrefsFromFunctionRecord({
    offset: 4198677, size: 16,
    callrefs: [{ from: 4198686, to: 4198662, type: 'CALL' }],
    dataxrefs: [{ from: 4198452, to: 4198677, type: 'DATA' }],
  }, 4198677);
  expect(refs?.to[0]).toMatchObject({ from: 4198452, to: 4198677, type: 'DATA' });
  expect(refs?.from[0]).toMatchObject({ from: 4198686, to: 4198662, type: 'CALL' });
});

it('never reports a malformed or failed reference query as an empty result', () => {
  for (const bad of [null, {}, '[]', [{}], [{ from: Number.MAX_SAFE_INTEGER + 1 }]]) {
    expect(() => queryXrefs(() => bad, 0, 'instruction')).toThrow('Invalid cross-reference');
  }
  expect(queryXrefs(() => [], 0, 'instruction')).toMatchObject({ from: [], to: [], address: 0 });
  expect(() => queryXrefs(() => [], '0xffffffffffffffff')).toThrow('invalid native address');
});

it('counts the data that points at a function without a known type', () => {
  const call = { from: 0x30, to: 8, type: 'CALL' };
  const pointer = { from: 0x40, to: 8, type: 'UNKNOWN' };
  const read = (command: string) => command.startsWith('af') ? [{ offset: 8, name: 'main', size: 20, codexrefs: [call] }]
    : command.startsWith('axtj') ? [call, pointer] : [];
  for (const scope of ['auto', 'function'] as const) {
    expect(queryXrefs(read, 8, scope).to.map(({ from, type }) => [from, type])).toEqual([[0x30, 'CALL'], [0x40, 'UNKNOWN']]);
  }
});

it('names thousands of references without scanning the function list for each', () => {
  const count = 10_000;
  const functions = Array.from({ length: count }, (_, i) => ({ offset: 0x40 * i, size: 0x40, name: 'fn' + i }));
  const inside = functions.map(fn => ({ addr: fn.offset + 8, type: 'CALL' }));
  const outside = { addr: 0x40 * count, type: 'CODE' };
  // answers like the engine: the start and size of the function at each address, or 0 for both.
  const run = (command: string) => {
    if (command === 'aflq') return functions.map(fn => '0x' + fn.offset.toString(16) + ' ' + fn.name).join('\n');
    const [, value, list] = /^%v \$(FB|FS) @@= (.*)$/.exec(command)!;
    return list.split(' ').map(at => Number(at) >= 0x40 * count ? '0x0' :
      '0x' + (value === 'FS' ? 0x40 : Number(at) & ~0x3f).toString(16)).join('\n') + '\n';
  };
  const started = performance.now();
  const { to, from } = enrichXrefNames({ to: inside, from: [outside], source: 'instruction' }, run);
  expect(performance.now() - started).toBeLessThan(3000);
  expect(to.map(ref => ref.name)).toEqual(functions.map(fn => fn.name));
  expect(from[0].name).toBe('0x9c400');
});

it('reads the instructions of many sites at once and says which ones it left out', () => {
  const asked: string[] = [];
  const run = (command: string) => {
    asked.push(command);
    if (command === 'omlj') return JSON.stringify([
      { from: 0x1000, to: 0x3000, perm: 'r-x', name: 'code' }, { from: 0x4000, to: 0x5000, perm: 'rw-', name: 'data' }]);
    if (command === 'olj') return '[]';
    return command.replace('pdj 1 @@@= ', '').match(/\S+ \d+/g)!.map(place => JSON.stringify([{ opcode: 'read ' + place }]) + '\n').join('');
  };
  const refs = (count: number) => Array.from({ length: count }, (_, i) => ({ addr: 0x1000 + i, from: 0x1000 + i, type: 'CALL' }));
  const few = readXrefSites({ to: refs(40), from: [{ addr: 1, from: 0x2fff, type: 'CALL' }], source: 'instruction' }, run);
  expect(few.to.map(ref => ref.opcode)).toEqual(refs(40).map(ref => 'read 0x' + ref.from.toString(16) + ' 32'));
  expect(few.from[0].opcode).toBe('read 0x2fff 1');
  expect(asked).toHaveLength(3);
  // data has no instruction, and an unmapped place no bytes.
  const outside = readXrefSites({ to: [0x4000, 0x9000].map(from => ({ addr: from, from, type: 'DATA' })), from: [], source: 'instruction' }, run);
  expect(outside.to.map(ref => [ref.opcode, ref.unread])).toEqual([[undefined, undefined], [undefined, undefined]]);
  const many = readXrefSites({ to: refs(2001), from: [], source: 'instruction' }, run).to;
  expect([many[1999].opcode, many[1999].unread, many[2000].opcode, many[2000].unread]).toEqual(['read 0x17cf 32', undefined, undefined, true]);
});

parity('shows the instruction of every caller as native disassembles it', async () => {
  // forty calls of 0x10d0, and a jump there in the last two bytes.
  const data = new Uint8Array(0xe2).fill(0xcc);
  for (let at = 0; at < 200; at += 5) data.set([0xe8, 0xcb - at, 0, 0, 0], at);
  data.set([0xeb, 0x16], 200);
  data[0xd0] = 0xc3;
  data.set([0xeb, 0xee], 0xe0);
  const folder = mkdtempSync(resolve(tmpdir(), 'rzweb-sites-test-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const path = resolve(folder, 'sites.bin');
  writeFileSync(path, data);
  const [refs, calls, jump] = reference(path, ['aa;axtj @ 0x10d0', 'pdj 40 @ 0x1000', 'pdj 1 @! 2 @ 0x10e0'],
    ['-n', '-a', 'x86', '-b', '64', '-m', '0x1000']).map(report => parseNativeJson(report));
  expect(refs).toHaveLength(41);
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'sites.bin', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: 0x1000 } },
    { deferAnalysis: true, enableCache: false, analysisDepth: 1 });
  await session.startAnalysisJob();
  expect(session.getXrefs(0x10d0, 'instruction').to.map(ref => [ref.from, ref.opcode]))
    .toEqual([...calls, ...jump].map(op => [op.offset, op.opcode]));
});

it('finds the owner of many addresses from split and overlapping blocks', () => {
  const blocks: Record<string, Array<{ addr: number; size: number }>> = {
    '0x100': [{ addr: 0x100, size: 0x40 }, { addr: 0x300, size: 0x10 }],
    '0x200': [{ addr: 0x210, size: 0x8 }, { addr: 0x200, size: 0x80 }],
  };
  const run = (command: string) => {
    const [, starts] = /^afbj @@= (.*)$/.exec(command)!;
    return starts.split(' ').map(start => JSON.stringify(blocks[start]) + '\n').join('');
  };
  const at = Array.from({ length: 0x320 }, (_, i) => '0x' + i.toString(16));
  const names = ownerNames(run, new Map([['0x100', 'split'], ['0x200', 'overlapped']]), at);
  const wrong = at.filter(address => names.get(address) !== (
    (+address >= 0x100 && +address < 0x140) || (+address >= 0x300 && +address < 0x310) ? 'split' :
      +address >= 0x200 && +address < 0x280 ? 'overlapped' : undefined));
  expect(wrong).toEqual([]);
});

it('prefers the innermost of two function ranges', () => {
  const functions = [{ name: 'outer', offset: 0x10, minbound: 0x10, maxbound: 0x90 }, { name: 'inner', offset: 0x40, size: 0x10 }];
  expect([0x20, 0x44, 0x60, 0x90].map(at => findFunctionAt(at, functions)?.name)).toEqual(['outer', 'inner', 'outer', undefined]);
});

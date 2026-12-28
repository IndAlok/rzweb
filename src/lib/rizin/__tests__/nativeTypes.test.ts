import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, type TestContext } from 'vitest';
import { kinds, languages, namedTypes } from '../../../../mcp/test/named-types.mjs';
import type { FunctionEdit } from '../../../../mcp/src/analysisInspection';
import { listTaken, type TypeEdit } from '../../../../mcp/src/typeWorkspace';
import { stripAnsi } from '../../utils/format';
import { parseNativeJson } from '../nativeJson';
import { fixture, fixtures, later, parity, reference, startSession, withEngine, withSample } from './engine';


async function analyzed(name: string, { onTestFinished }: Pick<TestContext, 'onTestFinished'>, analysisDepth = 2) {
  const { createContext } = await import('../contextStore');
  const session = await startSession();
  onTestFinished(() => session.close());
  const file = { name, data: fixture(name) };
  const config = { contextId: (await createContext(file)).id, deferAnalysis: true, analysisDepth };
  await session.open(file, config);
  await session.startAnalysisJob();
  const read = async (command: string) => parseNativeJson(await session.executeCommand(command));
  const reopen = async () => {
    await session.close();
    await session.open(file, { ...config, noAnalysis: true });
  };
  return { session, read, reopen, path: resolve(fixtures!, name) };
}

type Named = { name: string };
const names = (rows: Named[]) => rows.map(row => row.name).sort();

withSample('classes', parity)('opens and edits c++ functions under their native names', async context => {
  const { session, read, reopen, path } = await analyzed('classes', context);
  const total = 'geo::total(Shape const&, unsigned long)';
  const [nativeTotal, nativeArea, functions] = reference(path,
    ["aaa;tfj '" + total + "'", "tfj 'Square::area(int) const'", 'aflj']);
  expect(session.inspectType('callable', total).record).toEqual(parseNativeJson(nativeTotal));
  expect(session.inspectType('callable', 'Square::area(int) const').record).toEqual(parseNativeJson(nativeArea));
  expect(() => session.inspectType('callable', "geo::total';af- @ main;'")).toThrow('Unknown prototype.');
  const place = (name: string) => (parseNativeJson(functions) as (Named & { offset: number })[]).find(row => row.name === name)!.offset;
  const at = place('dbg.' + total);
  const before = session.describeFunction(at)!;
  expect(before.prototype).toEqual({ returns: 'int',
    parameters: [{ name: 'shape', type: 'const struct Shape *' }, { name: 'count', type: 'long unsigned int' }] });

  const flags = await read('flj');
  const callables = names(await read('tfj'));
  const changed = { returns: 'unsigned int',
    parameters: [{ name: 'shape', type: 'const struct Shape *' }, { name: 'times', type: 'unsigned int' }] };
  expect(await session.editFunction(at, { kind: 'prototype', ...before.prototype! })).toMatchObject({ changed: false });
  expect(await session.editFunction(at, { kind: 'prototype', ...changed }))
    .toMatchObject({ changed: true, function: { record: { name: 'dbg.' + total }, prototype: changed } });
  // rizin's parser needs a temporary name, which must not remain.
  expect(names(await read('flj'))).toEqual(names(flags));
  expect(names(await read('tfj'))).toEqual([...callables, 'dbg.' + total].sort());

  // a method's hidden argument type ends in a space.
  const area = place('dbg.Square::area(int) const');
  const method = session.describeFunction(area)!.prototype!;
  expect(method.parameters).toEqual([{ name: 'this', type: 'const struct Square * const' }, { name: 'scale', type: 'int' }]);
  await session.editFunction(area, { kind: 'prototype', ...method, parameters: [method.parameters[0], { name: 'scale', type: 'short' }] });
  const shown = () => [at, area].map(place => session.describeFunction(place)).map(info => [info?.record.name, info?.signature]);
  const after = shown();
  expect(after).toEqual([
    ['dbg.' + total, 'unsigned int dbg.' + total + '(const struct Shape *shape, unsigned int times);'],
    ['dbg.Square::area(int) const', 'int dbg.Square::area(int) const(const struct Square * const this, short scale);'],
  ]);
  await reopen();
  expect(shown()).toEqual(after);
  expect(session.describeFunction(at)?.prototype).toEqual(changed);
});

parity('creates a function under the name that rizin would give it', async context => {
  const { session, read, path } = await analyzed('tiny', context, 1);
  const [report] = reference(path, ['aa;afij @ sym.inc']);
  const at = '0x' + (parseNativeJson(report)[0].offset as number).toString(16);
  const name = 'fcn.' + at.slice(2).padStart(8, '0');
  const [created] = reference(path, ['aa;af- @ ' + at + ';af ' + name + ' @ ' + at + ';afij @ ' + at]);
  await session.editFunction(at, { kind: 'remove' });
  expect(await session.editFunction(at, { kind: 'create', name })).toMatchObject({ changed: true });
  expect(await read('afij @ ' + at)).toEqual(parseNativeJson(created));
  await session.editFunction(at, { kind: 'remove' });
  for (const wrong of ['', ' b', 'a\tb', 'b\\', 'x'.repeat(256)]) {
    await expect(session.editFunction(at, { kind: 'create', name: wrong })).rejects.toThrow('A function name has 1 to 255 characters');
  }
  expect(await read('afij @ ' + at)).toEqual([]);
});

withEngine('sizes integers like the compilers of each system', async context => {
  const { createContext } = await import('../contextStore');
  const session = await startSession();
  context.onTestFinished(() => session.close());
  const members = 'char a; unsigned b; char c; signed long d; char e; unsigned long int f; char g; short int h;';
  for (const [name, declaration, wanted] of [
    ['tiny', members + ' char i; pid_t j;', [0, 4, 8, 16, 24, 32, 40, 42, 44, 48]],
    ['pe64.exe', members, [0, 4, 8, 12, 16, 20, 24, 26]],
    ['elf32', members + ' char i; signed j;', [0, 4, 8, 12, 16, 20, 24, 26, 28, 32]],
    ['msp430.o', members, [0, 2, 4, 6, 10, 12, 16, 18]],
  ] as const) {
    const file = { name, data: fixture(name) };
    await session.open(file, { contextId: (await createContext(file)).id, deferAnalysis: true, noAnalysis: true });
    await session.executeCommand('td "struct sizes {' + declaration + '};"');
    expect([name, ...session.inspectType('type', 'sizes').layout!.map(member => member.offset)]).toEqual([name, ...wanted]);
    await session.close();
  }
});

withSample('layouts', parity)('gives variables and parameters array and function pointer types', async context => {
  const { session, reopen, path } = await analyzed('layouts', context, 1);
  const source = 'struct pair { int a; char b[3]; };\ntypedef struct pair pair_t;\ntypedef int (*callback)(int code);';
  const [variables] = reference(path, ['aa;afvlj @ main']);
  const [{ name }] = (parseNativeJson(variables) as { stack: Named[] }).stack;
  const type = (value: string): FunctionEdit => ({ kind: 'variable-type', name, type: value });
  const main = parseNativeJson(await session.executeCommand('afij @ main'))[0].offset as number;
  const current = () => session.describeFunction(main)!.variables.find(item => item.name === name)!.type;
  await session.editType({ kind: 'import', source });

  const wanted = ['char [16]', 'char[16]', 'struct pair [2]', 'int *[4]', 'char [2][8]', 'const struct pair *', 'callback'];
  const stored = reference(path, ['aa;td "' + source.replace(/\n/g, ' ') + '"', ...wanted.map(value => `afvt ${name} '${value}' @ main;afvlj @ main`)]).slice(1);
  for (const [i, value] of wanted.entries()) {
    expect((await session.editFunction(main, type(value))).function).toMatchObject({ address: '0x' + main.toString(16) });
    // the release drops const on type database names.
    expect(current().replace('const ', ''), value).toBe((parseNativeJson(stored[i]) as { stack: { type: string }[] }).stack[0].type);
  }
  await session.editFunction(main, type('const pair_t *'));
  expect(current()).toBe(later ? 'const pair_t *' : 'pair_t *');
  // the release reads these as int and int [3].
  for (const [value, shown] of [['int (*)(char *, int)', `int (*${name})(char *arg0, int arg1)`], ['int (*)[3]', 'int (*)[3]']]) {
    await session.editFunction(main, type(value));
    expect(current()).toBe(shown);
    await reopen();
    expect(current()).toBe(shown);
  }
  await session.editFunction(main, type('char [16]'));
  expect(await session.editFunction(main, type(' char[16] '))).toMatchObject({ changed: false });
  const head = session.snapshot().head;
  for (const [value, reason] of [
    ['int (*[4])(int)', 'Enter a named C type'], ['int (*)(int);', 'Enter a named C type'], ['char []', 'Enter a named C type'],
    ['char [0]', 'Enter a named C type'], ['char [99999999999]', 'Enter a named C type'], ['char [4+4]', 'Enter a named C type'],
    ['struct nope', 'does not know the type struct nope'], ['nope [4]', 'does not know the type nope'],
  ]) {
    await expect(session.editFunction(main, type(value)), value).rejects.toThrow(reason);
    expect(current(), value).toBe('char [16]');
  }
  expect(session.snapshot().head).toBe(head);

  const dispatch = parseNativeJson(await session.executeCommand('afij @ sym.dispatch'))[0].offset as number;
  const parameters = [{ name: 'line', type: 'char [16]' }, { name: 'pairs', type: 'const struct pair [2]' },
    { name: 'cells', type: 'int *[4]' }, { name: 'rows', type: 'int (*)[3]' }, { name: 'done', type: 'void (*)(int, char *text)' }];
  const edit = { kind: 'prototype', returns: 'int', parameters } as const;
  await session.editFunction(dispatch, edit);
  const signature = 'int sym.dispatch(char line[16], const struct pair pairs[2], int *cells[4], int (*rows)[3], void (*done)(int arg0, char *text));';
  expect(session.describeFunction(dispatch)?.signature?.trim()).toBe(signature);
  expect(await session.editFunction(dispatch, { ...edit, ...session.describeFunction(dispatch)!.prototype! })).toMatchObject({ changed: false });
  await expect(session.editFunction(dispatch, { ...edit, parameters: [{ name: 'item', type: 'struct nope *' }] })).rejects.toThrow('does not know the type struct nope *');
  await reopen();
  expect(session.describeFunction(dispatch)?.signature?.trim()).toBe(signature);
  expect(current()).toBe('char [16]');
});

const pointHeader = `#ifndef POINT_H
#define POINT_H
#ifdef __cplusplus
extern "C" {
#endif
#define COUNT 4
struct point { short x; long y; };
enum tone { DARK = 1 << 3, PALE, BOTH = DARK | PALE, NONE = -1 };
#ifdef __cplusplus
}
#endif
#endif
`;
const shapeHeader = `#pragma once
#include <stdint.h>
#include "sub/point.h"
#define NAME_SIZE (COUNT * 2 + 1)
#define API extern
/* the corners and
   a name */
struct shape {
  char tag;
  struct point at[COUNT]; // corners
  char name[NAME_SIZE];
  unsigned int kind : COUNT - 1, level : 5;
  uint16_t codes[COUNT];
  enum tone tone;
};
API int area(const struct shape *shape, enum tone tone);
`;

withEngine('imports headers that include each other and lays them out like gcc', async context => {
  const { session, reopen } = await analyzed('tiny', context, 1);
  const files = [{ name: 'shape.h', text: shapeHeader }, { name: 'point.h', text: pointHeader }];
  const load = (change: Partial<TypeEdit>) => session.editType({ kind: 'import', ...change } as TypeEdit);
  const head = session.snapshot().head;
  const known = await session.executeCommand('tj;tfj');
  for (const [reason, ...given] of [
    ['Choose these files too, or leave out their #include: sub/point.h (shape.h:3).', files[0]],
    ['point.h:3: RzWeb cannot work out #if __STDC__ > 1', files[0], { name: 'point.h', text: pointHeader.replace('#ifdef __cplusplus', '#if __STDC__ > 1') }],
    ['Rizin cannot read the declaration at point.h:7.', files[0], { name: 'point.h', text: pointHeader.replace('long y;', 'long y') }],
    ['The C header exceeds 64 KiB.', ...files, { name: 'long.h', text: '//' + 'x'.repeat(65536) + '\n'.repeat(65536) + 'int far;' }],
  ] as [string, ...typeof files][]) await expect(load({ files: given })).rejects.toThrow(reason);
  await expect(load({})).rejects.toThrow('Give the declarations as source or as files.');
  await expect(load({ source: 'int a;', files })).rejects.toThrow('Give the declarations as source or as files.');
  expect(await session.executeCommand('tj;tfj')).toBe(known);
  expect(session.snapshot().head).toBe(head);

  expect(await load({ files })).toMatchObject({ types: ['point', 'shape', 'tone'], callables: ['area'], left_out: ['<stdint.h> (shape.h:2)'] });
  await reopen();
  const shape = session.inspectType('type', 'shape');
  expect(shape.layout!.map(({ name, offset, size, bit }) => [name, offset, size, bit])).toEqual([
    ['tag', 0, 1, undefined], ['at', 8, 64, undefined], ['name', 72, 9, undefined], ['kind', 81, 4, 0], ['level', 81, 4, 3],
    ['codes', 82, 8, undefined], ['tone', 92, 4, undefined],
  ]);
  expect([shape.size, shape.align]).toEqual([96, 8]);
  expect(session.inspectType('type', 'tone').members).toMatchObject({ values: { DARK: 8, PALE: 9, BOTH: 9 } });
  expect(session.inspectType('callable', 'area').record).toMatchObject({ ret: 'int',
    args: [{ name: 'shape', type: 'const struct shape *' }, { name: 'tone', type: 'enum tone' }] });
});

type Typed = { name: string; type: string; addr: string };

withSample('layouts', parity)('keeps types at addresses like the release does', async context => {
  const { session, read, reopen, path } = await analyzed('layouts', context);
  const [symbols] = reference(path, ['aaa;avglj']);
  expect(await read('avglj')).toEqual(parseNativeJson(symbols));
  const at = Object.fromEntries((parseNativeJson(symbols) as Typed[]).map(row => [row.name, row.addr]));
  const [middle, free] = [16n, 24n].map(offset => '0x' + (BigInt(at.scratch) + offset).toString(16));
  // the release counts nine bytes.
  const header = 'struct span { long at; char last; };';
  await session.editType({ kind: 'import', source: header });
  const edits = [
    { place: at.first, edit: { kind: 'set', type: 'struct span' }, command: 'avgt first "struct span"' },
    { place: at.scratch, edit: { kind: 'set', type: 'char [16]', name: 'text' }, command: 'avgt scratch "char [16]";avgn scratch text' },
    { place: middle, edit: { kind: 'set', type: 'const char *', name: 'next' }, command: 'avga next "const char *" @ ' + middle },
    { place: at['completed.0'], edit: { kind: 'remove' }, command: 'avgm completed.0' },
  ] as const;
  const [kept, flags, shown] = reference(path, ['aaa;td "' + header + '";' + edits.map(({ command }) => command).join(';') + ';avglj', 'flj', 'pd 2 @ ' + at.scratch]);
  for (const { place, edit } of edits) {
    expect(await session.editTypedAddress(place, edit)).toMatchObject({ changed: true });
  }
  expect(await session.editTypedAddress(at.first, { kind: 'set', type: 'span' })).toMatchObject({ changed: false });
  const mine = (rows: Named[]) => rows.filter(({ name }) => /first|scratch|text|next|completed/.test(name));
  expect(mine(await read('flj'))).toEqual(mine(parseNativeJson(flags)));
  expect(stripAnsi(await session.executeCommand('pd 2 @ ' + at.scratch)).trim()).toBe(shown);
  for (let i = 0; i < 2; i++) {
    expect(await read('avglj')).toEqual(parseNativeJson(kept));
    await reopen();
  }

  const head = session.snapshot().head;
  for (const [place, edit, reason] of [
    [free, { kind: 'set', type: 'struct nope' }, 'does not know the size of struct nope'],
    [free, { kind: 'set', type: 'struct nope *' }, 'does not know the type struct nope *'],
    [free, { kind: 'set', type: 'void' }, 'does not know the size of void'],
    [free, { kind: 'set', type: 'int;af- @ main' }, 'Enter a named C type'],
    [free, { kind: 'set', type: 'int', name: 'main' }, 'The name main is already in use'],
    [free, { kind: 'set', type: 'int', name: 'next' }, 'The name next is already in use'],
    [free, { kind: 'set', type: 'int', name: 'two words' }, 'Enter a C identifier'],
    [free, { kind: 'set', type: 'char [41]' }, '41 bytes at ' + free + ' overlap first (struct span) at ' + at.first],
    [middle, { kind: 'set', type: 'char [49]' }, '49 bytes at ' + middle + ' overlap first'],
    ['0x' + (BigInt(at.first) + 15n).toString(16), { kind: 'set', type: 'char' }, 'overlap first'],
    [at.scratch, { kind: 'set', type: 'char [17]' }, 'overlap next (const char *)'],
    ['0x500000', { kind: 'set', type: 'int' }, 'must fit inside readable mappings'],
    ['0xffffffffffffffff', { kind: 'set', type: 'int' }, 'Missing or invalid native address'],
    [free, { kind: 'remove' }, 'No type starts at ' + free],
  ] as const) {
    await expect(session.editTypedAddress(place, edit), reason).rejects.toThrow(reason);
  }
  expect(await read('avglj')).toEqual(parseNativeJson(kept));
  expect(session.snapshot().head).toBe(head);
  await session.editTypedAddress(free, { kind: 'set', type: 'char [40]' });
  expect(((await read('avglj')) as Typed[]).find(({ addr }) => addr === free)).toMatchObject({ name: 'data_' + free.slice(2), type: 'char [40]' });
});

// the release restores these on project open.
withEngine.each(['dwarf4', 'libmaths.so'])('changes of a variable from debug information last: %s', async (name) => {
  const { onTestFinished } = await import('vitest');
  const { session, read, reopen } = await analyzed(name, { onTestFinished }, 1);
  const before = await read('avglj') as Typed[];
  expect(before).toMatchObject([{ name: 'origin', type: 'Point' }]);
  const [{ addr }] = before;
  await reopen();
  expect(await read('avglj')).toEqual(before);
  await session.editTypedAddress(addr, { kind: 'set', type: 'short [2]', name: 'corner' });
  const project = await session.exportProject('raw');
  await reopen();
  expect(await read('avglj')).toEqual([{ name: 'corner', type: 'short [2]', size: 4, addr }]);
  await session.editTypedAddress(addr, { kind: 'remove' });
  await reopen();
  expect(await read('avglj')).toEqual([]);
  await session.importProject(project);
  expect(await read('avglj')).toMatchObject([{ name: 'corner', type: 'short [2]' }]);
});

// the release takes bit fields one by one, from these types only.
const entryHeader = `enum shade { DARK = 1, PALE = 4 };
struct spot { short x; int y; };
typedef int (*handler)(struct spot *at, enum shade tone);
union number { unsigned char bytes[8]; double real; unsigned int word; };
struct entry {
  char tag;
  struct spot at;
  enum shade tone;
  uint32_t kind : 3;
  uint32_t level : 5;
  uint32_t code : 12;
  handler run;
  union number value;
  unsigned short codes[4];
  char last;
};`;
const entryValues = [
  ['tag', 0, 0, '"a"'], ['at.x', 4, 0, '3'], ['at.y', 8, 0, '-4'], ['tone', 12, 0, 'PALE'],
  ['kind', 16, 0, '5'], ['level', 16, 3, '17'], ['code', 17, 0, '1000'], ['run', 24, 0, '0x401126'],
  ['value.bytes', 32, 0, '[0, 0, 0, 0, 0, 0, 248, 63]'], ['value.real', 32, 0, '1.5'], ['value.word', 32, 0, '0'],
  ['codes', 40, 0, '[1, 2, 3, 4]'], ['last', 48, 0, '"z"'],
];

withSample('layouts', parity)('an imported header, a structure in data and a changed prototype come back with their revision', async context => {
  const { session, read, reopen, path } = await analyzed('layouts', context);
  const { getRevision } = await import('../contextStore');
  const at = (parseNativeJson(reference(path, ['aaa;avglj'])[0]) as Typed[]).find(({ name }) => name === 'first')!.addr;
  const reports = ['tsj entry', 'tsj spot', 'tuj number', 'tej shade', 'ttj handler', 'avglj', 'afij @ sym.dispatch'];
  const known = reference(path, ['aaa;td "' + entryHeader.replace(/\n */g, ' ') + '";avgt first "struct entry";' +
    'afs "int sym.dispatch(struct entry *item, enum shade tone)" @ sym.dispatch', ...reports]).slice(1).map(text => parseNativeJson(text));
  const signature = 'int sym.dispatch(struct entry *item, enum shade tone);';
  // rizin 0.10 drops the return type when debug info lacks the prefix.
  expect(known.at(-1)[0].signature).toBe(later ? signature.slice(4) : signature);
  const same = async () => {
    for (const [i, report] of reports.entries()) {
      const shown = await read(report);
      if (report.startsWith('afij')) expect(shown[0].signature).toBe(signature);
      else expect(shown, report).toEqual(known[i]);
    }
    const { size, values } = session.inspectType('type', 'entry', at);
    expect(size).toBe(56);
    expect(values!.map(({ name, offset, bit = 0, value }) => [name, offset, bit, value])).toEqual(entryValues);
  };
  const back = async (id: string) => session.importProject((await getRevision(id))!.rzdb, id);

  const started = session.snapshot().head!;
  await session.editType({ kind: 'import', source: entryHeader });
  await session.editTypedAddress(at, { kind: 'set', type: 'struct entry' });
  await session.editFunction((await read('afij @ sym.dispatch'))[0].offset, { kind: 'prototype', returns: 'int',
    parameters: [{ name: 'item', type: 'struct entry *' }, { name: 'tone', type: 'enum shade' }] });
  await same();
  const finished = session.snapshot().head!;
  await reopen();
  await same();
  await back(started);
  expect(() => session.inspectType('type', 'entry')).toThrow('Unknown type.');
  expect((await read('avglj') as Typed[]).find(({ addr }) => addr === at)).toMatchObject({ name: 'first', type: 'uint8_t [56]' });
  expect((await read('afij @ sym.dispatch'))[0].signature).not.toContain('entry');
  await back(finished);
  await same();
});

parity('a program that only declares types of the system opens with the types of rizin', async ({ onTestFinished }) => {
  const path = resolve('mcp/test/debug/declared.o');
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'declared.o', data: Uint8Array.from(readFileSync(path)) }, { enableCache: false, deferAnalysis: true });
  const [known] = reference(path, ['tj']);
  expect(parseNativeJson(known)).toContainEqual({ type: 'tm', kind: 'struct', size: 0 });
  expect(await session.executeCommand('tj').then(parseNativeJson)).toEqual(parseNativeJson(known));
});

const jobHeader = `struct job {
  int id;
  struct { unsigned short lo, hi; } range;
  union { int i; float f; } u;
  struct { int a; struct { char x; } deep; } arr[3];
  enum { IDLE = -3, BUSY } mode;
};
enum level { LOW = -2, MID = 0, TOP = 64 };
typedef struct { enum level at; } limits_t;
int run(struct job *next);
`;

withEngine('a definition with unnamed parts and negative values can be saved as it is offered', async context => {
  const { session, reopen } = await analyzed('tiny', context, 1);
  const type = (name: string) => session.inspectType('type', name);
  const unnamed = async () => (parseNativeJson(await session.executeCommand('tj')) as { type: string }[])
    .filter(row => row.type.startsWith('anonymous ')).length;
  await session.editType({ kind: 'import', source: jobHeader });
  expect(type('job').declaration!.trim()).toBe(`struct job {
	int id;
	struct {
		unsigned short lo;
		unsigned short hi;
	} range;
	union {
		int i;
		float f;
	} u;
	struct {
		int a;
		struct {
			char x;
		} deep;
	} arr[3];
	enum {
		IDLE = -3,
		BUSY = -2
	} mode;
};`);
  expect(type('level').declaration).toContain('LOW = -2,');
  expect(type('limits_t').declaration!.trim()).toBe('typedef struct {\n\tenum level at;\n} limits_t;');
  expect(type('level').members).toMatchObject({ values: { LOW: -2 } });

  const before = ['job', 'level', 'limits_t'].map(type);
  const parts = await unnamed();
  for (const { name, declaration } of before) {
    expect((await session.editType({ kind: 'replace', name, source: declaration!, confirm: true })).changed, name).toBe(false);
  }
  expect(['job', 'level', 'limits_t'].map(type)).toEqual(before);
  const wider = before[0].declaration!.replace('char x;', 'long x;');
  expect(await session.editType({ kind: 'replace', name: 'job', source: wider })).toMatchObject({ needsConfirm: true, callables: ['run'] });
  expect((await session.editType({ kind: 'replace', name: 'job', source: wider, confirm: true })).types).toEqual(['job']);
  expect([type('job').declaration, await unnamed()]).toEqual([wider, parts]);
  await expect(session.editType({ kind: 'replace', name: type('limits_t').target!.slice(7), source: 'struct other { int a; };' }))
    .rejects.toThrow('This type has no name of its own. Change it in the definition of limits_t.');
  await reopen();
  expect(type('job').declaration).toBe(wider);

  // the entry's second instruction reads as negative.
  const at = BigInt(parseNativeJson(await session.executeCommand('iej'))[0].vaddr) + 4n;
  const bytes = stripAnsi(await session.executeCommand('p8 4 @ ' + at)).trim();
  const value = Buffer.from(bytes, 'hex').readInt32LE();
  expect(value).toBeLessThan(0);
  await session.editType({ kind: 'import', source: 'enum code { FIRST = ' + value + ' };\nstruct start { enum code code; };' });
  expect(session.inspectType('type', 'start', `0x${at.toString(16)}`).values).toMatchObject([{ name: 'code', value: 'FIRST' }]);
});

withEngine('a changed header replaces what it defined before after a question', async context => {
  const { session, reopen } = await analyzed('tiny', context, 1);
  const load = (source: string, confirm?: boolean) => session.editType({ kind: 'import', source, confirm });
  const all = () => session.executeCommand('tj;tsj;tej;tfj');
  await load(jobHeader);
  expect(await load(jobHeader)).toMatchObject({ changed: false, types: [] });
  expect((await load(jobHeader + 'struct spare { int z; };')).types).toEqual(['spare']);
  await session.editType({ kind: 'remove', name: 'spare' });

  const changed = jobHeader.replace('TOP = 64', 'TOP = 65').replace('struct job *next', 'struct job *next, int count') + 'struct spare { int z; };';
  const known = await all();
  const head = session.snapshot().head;
  const asked = await load(changed);
  expect(asked).toMatchObject({ changed: false, needsConfirm: true, types: ['level', 'limits_t'], callables: ['run'] });
  expect(listTaken(asked)).toBe('Rizin already has types named level, limits_t and a function type named run.');
  expect([await all(), session.snapshot().head]).toEqual([known, head]);
  expect(await load(changed, true)).toMatchObject({ changed: true, types: ['level', 'spare'], callables: ['run'] });
  await reopen();
  expect(session.inspectType('type', 'level').declaration).toContain('TOP = 0x41');
  expect(session.inspectType('callable', 'run').record).toMatchObject({ args: [{ name: 'next' }, { name: 'count' }] });

  await expect(load('struct twice { int a; };\nstruct twice { int b; };')).rejects.toThrow('"twice" already exists');
  for (const field of ['unsigned : 3;', 'int a : 2, : 0;', 'uint32_t : 4;', 'unsigned long int:5;']) {
    await expect(load('struct bits {\n  int first : 3;\n  ' + field + '\n};')).rejects
      .toThrow('Rizin needs a name for every bit field. Name the one at line 3 and import again.');
  }
});

parity('a program with types of its own under the names of the databases opens with the types of rizin', async ({ onTestFinished }) => {
  const names = ['bool', 'sock_domain', 'access_perm', 'size_t', 'uint32_t', 'tm', 'FILE'];
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-names-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const session = await startSession();
  onTestFinished(() => session.close());
  for (const language of Object.keys(languages)) for (const whole of [false, true]) {
    const data = namedTypes(names.map((name, i) => ({ name, kind: kinds[i % kinds.length] })), { language, whole });
    const path = join(folder, `${language}-${whole}.o`);
    writeFileSync(path, data);
    await session.open({ name: 'names.o', data: Uint8Array.from(data) }, { enableCache: false, deferAnalysis: true });
    expect(session.snapshot().notices.map(({ code }) => code), path).not.toContain('missing-types');
    expect(await session.executeCommand('tj').then(parseNativeJson), path).toEqual(parseNativeJson(reference(path, ['tj'])[0]));
  }
});

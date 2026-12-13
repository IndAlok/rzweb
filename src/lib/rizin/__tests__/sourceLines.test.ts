import { resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { parseNativeJson } from '../../../../mcp/src/nativeJson';
import { fixture, fixtures, parity, reference, startSession } from './engine';
import { lineAt, lineSamples, linesShown, lineStarts, matchSources, shortPaths } from '../../../../mcp/src/sourceLines';

const rows = [
  { file: '/b/util.c', line: 3, addr: 0x10 }, { file: '/b/util.c', line: 3, addr: 0x14 }, { file: '/b/util.c', line: 4, addr: 0x18 },
  { line: 0, addr: 0x20 }, { file: '/a/util.c', line: 4, addr: 0x20 }, { file: '/a/util.c', line: 9, addr: 0x20 }, { line: 0, addr: 0x28 },
];

it('names the line of an address and where each line starts', () => {
  const starts = lineStarts(rows);
  expect(starts.get(0x20)).toEqual({ file: '/a/util.c', line: 4 });
  expect(starts.has(0x28)).toBe(false);
  expect([...linesShown([0x10, 0x14, 0x15, 0x18, 0x20, 0x28], starts).keys()]).toEqual([0x10, 0x18, 0x20]);
  const samples = lineSamples(rows);
  expect(lineAt(samples, 0x16)).toEqual({ file: '/b/util.c', line: 3 });
  expect(lineAt(samples, 0xf)).toBeNull();
  expect(lineAt(samples, 0x30)).toBeNull();
});

it('leaves out the common folder of source paths', () => {
  expect([...shortPaths(['/work/app/net/util.c', '/work/app/ui/util.c', '/work/app/main.c']).values()]).toEqual(['net/util.c', 'ui/util.c', 'main.c']);
  expect([...shortPaths(['/fixture/shapes.c']).values()]).toEqual(['shapes.c']);
  expect([...shortPaths(['C:\\a\\x.c', '/a/x.c']).values()]).toEqual(['C:/a/x.c', '/a/x.c']);
});

it('matches source files by the longest end of their paths and names several that fit', () => {
  const offered = ['app/net/util.c', 'app/ui/util.c', 'old/ui/util.c', 'app/main.c'];
  expect(matchSources(['/work/app/net/util.c', '/build/ui/util.c', 'D:\\x\\main.c', '/usr/include/stdio.h', '/work/app/net/util.c'], offered)).toEqual([
    { wanted: '/work/app/net/util.c', found: ['app/net/util.c'], nameOnly: false },
    { wanted: '/build/ui/util.c', found: ['app/ui/util.c', 'old/ui/util.c'], nameOnly: false },
    { wanted: 'D:\\x\\main.c', found: ['app/main.c'], nameOnly: true },
  ]);
  expect(matchSources(['main.c'], ['main.c'])).toEqual([{ wanted: 'main.c', found: ['main.c'], nameOnly: false }]);
});

parity('puts lines beside the instructions where native prints them', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  for (const [name, functions] of Object.entries({ 'debug-pie': ['main', 'sym.sum'], dwarf4: ['main', 'sym.area'] })) {
    const listings = reference(resolve(fixtures!, name), ['aa', ...functions.map(at => 'pdf @ ' + at)]).slice(1);
    await session.open({ name, data: fixture(name) }, { noAnalysis: true, deferAnalysis: true });
    await session.executeCommand('aa');
    const starts = lineStarts(parseNativeJson(await session.executeCommand('ixj')) as unknown[]);
    for (const [i, at] of functions.entries()) {
      const printed = [...listings[i].matchAll(/(0x[0-9a-f]+) .*; (\w+\.c:\d+)/g)].map(([, address, line]) => [Number(address), line]);
      const { ops } = JSON.parse(await session.executeCommand('pdfj @ ' + at)) as { ops: { offset: number }[] };
      expect(printed.length).toBeGreaterThan(0);
      expect([...linesShown(ops.map(({ offset }) => offset), starts)].map(([address, { file, line }]) => [address, `${file.split('/').pop()}:${line}`])).toEqual(printed);
    }
  }
});

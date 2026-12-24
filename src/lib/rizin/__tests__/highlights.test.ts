import { resolve } from 'node:path';
import { expect } from 'vitest';
import { highlightColors, readHighlights } from '../../../../mcp/src/annotation';
import { requireAddress } from '../analysisModel';
import { readGraph, readListing } from '../listing';
import { fixture, fixtures, parity, reference, startSession } from './engine';

parity('keeps highlights like the release does, and shows them in the graph', async ({ onTestFinished }) => {
  const { createContext } = await import('../contextStore');
  const session = await startSession();
  onTestFinished(() => session.close());
  const file = { name: 'tiny', data: fixture('tiny') };
  const config = { contextId: (await createContext(file)).id, deferAnalysis: true, analysisDepth: 1 };
  await session.open(file, config);
  await session.startAnalysisJob();
  const main = session.listFunctions().items.find(({ name }) => name === 'main')!.addr;
  const rows = readListing(await session.getFunctionDetails(main)).lines.map(({ offset }) => offset);
  const set = (at: number, value: string) => session.editAnnotation({ kind: 'highlight', address: rows[at], value });
  const listed = () => session.executeCommand('ecHj');

  const places = rows.slice(0, highlightColors.length).map(requireAddress);
  const all = highlightColors.map((color, i) => 'ecHi ' + color + ' @ ' + places[i]).join(';');
  const [native, replaced, white, cleared] = reference(resolve(fixtures!, 'tiny'), [
    'aa;' + all + ';ecHj', 'ecHi cyan @ ' + places[0] + ';ecHj', 'ecHi white @ ' + places[1] + ';ecHj', 'ecH- @ ' + places[0] + ';ecHj']);
  for (const [i, color] of highlightColors.entries()) expect(await set(i, color)).toMatchObject({ changed: true, previous: '', value: color });
  expect((await listed()).trim()).toBe(native);
  expect([...readHighlights(native).values()]).toEqual(highlightColors);
  expect(await set(0, 'red')).toMatchObject({ changed: false });
  expect(await set(0, 'cyan')).toMatchObject({ changed: true, previous: 'red' });
  expect((await listed()).trim()).toBe(replaced);

  await session.close();
  await session.open(file, { ...config, noAnalysis: true });
  expect((await listed()).trim()).toBe(replaced);
  const [entry] = readGraph(await session.getFunctionDetails(main, false, true)).nodes;
  expect(entry.highlight).toBe('cyan');
  expect(entry.body!.split('\n').filter(line => line.startsWith('▸ '))).toHaveLength(highlightColors.length);

  // rizin has more colours, and a terminal can use them.
  await session.executeCommand('ecHi white @ ' + places[1]);
  expect((await listed()).trim()).toBe(white);
  expect(readHighlights(await listed()).get(rows[1])).toBe('#7f7f7f');
  await set(0, '');
  expect((await listed()).trim()).toBe(cleared);
  for (const color of ['white', 'red;aaa', 'Red']) await expect(set(2, color)).rejects.toThrow('Choose one of the colors');
  expect((await listed()).trim()).toBe(cleared);
});

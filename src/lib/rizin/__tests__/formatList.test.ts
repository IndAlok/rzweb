import { expect, it } from 'vitest';
import { formats } from '../../../../mcp/src/containers/formats';
import { containers, fileFormats, findFormats, processors } from '../../../../mcp/src/formatSearch';
import { listFormats, listProcessors } from '../../../../mcp/src/targetFacts';
import { fixture, grown, startSession, withEngine } from './engine';

const text = (value: string) => "'" + value.replace(/[\\']/g, '\\$&') + "'";
const rows = (name: string, type: string, items: string[][]) =>
  `export const ${name}: [${type}][] = [\n${items.map((item) => `  [${item.join(', ')}],\n`).join('')}];\n`;

withEngine('the list of formats is the one of the packaged engine', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'raw.bin', data: fixture('raw.bin') }, { noAnalysis: true });
  const tables = { Lij: await session.executeCommand('Lij'), Laj: await session.executeCommand('Laj') };
  const run = (command: string) => tables[command as keyof typeof tables];
  if (grown) {
    expect(listFormats(run).map(({ name }) => name)).toEqual(expect.arrayContaining(fileFormats.map(([id]) => id)));
    expect(listProcessors(run).map(({ arch }) => arch)).toEqual(expect.arrayContaining(processors.map(([arch]) => arch)));
    return;
  }
  await expect([
    '// what can be opened: the tables of the packaged engine and the readers in containers/. formatList.test.ts writes this file when it runs with -u.\n',
    rows('fileFormats', 'id: string, name: string', listFormats(run).map(({ name, description }) => [text(name), text(description)])),
    rows('processors', 'arch: string, name: string, bits: number[]', listProcessors(run).map(({ arch, description, bits }) => [text(arch), text(description), `[${bits.join(', ')}]`])),
    rows('containers', 'id: string, name: string, endings: string[]', formats.map(({ id, name, endings }) => [text(id), text(name), `[${endings.map(text).join(', ')}]`])),
  ].join('')).toMatchFileSnapshot('../../../../mcp/src/formatList.ts');
});

it('every container that can be read is listed', () => {
  expect(containers).toEqual(formats.map(({ id, name, endings }) => [id, name, endings]));
});

it('a search finds names, short names and endings', () => {
  expect(findFormats()).toEqual({ fileFormats, processors, containers });
  expect(findFormats('android').containers.map(([id]) => id)).toEqual(['android-boot', 'android-vendor-boot', 'android-sparse']);
  expect(findFormats('.APK').containers.map(([id]) => id)).toEqual(['zip']);
  expect(findFormats('power thumb').processors).toEqual([]);
  expect(findFormats('nintendo boy').fileFormats.map(([id]) => id)).toEqual(['ningb', 'ningba']);
  expect(findFormats('mips').processors).toEqual([['mips', 'MIPS', [16, 32, 64]]]);
});

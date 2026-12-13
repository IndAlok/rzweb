import { readFileSync } from 'node:fs';
import { expect, it, onTestFinished } from 'vitest';
import { parseNativeJson } from '../nativeJson';
import { runtime, startSession } from './engine';

const source = readFileSync('samples/harbour.c', 'utf8');
const data = Uint8Array.from(readFileSync('samples/harbour.elf'));

// samples/build.sh makes the bytes. catches a source change without a rebuild.
it.skipIf(!runtime)('the sample program opens and shows what its source has', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'harbour', data }, { enableCache: false, deferAnalysis: true });
  await session.startAnalysisJob();
  const read = async <T>(command: string) => parseNativeJson(await session.executeCommand(command)) as T[];
  const functions = (await read<{ name: string }>('aflj')).map(({ name }) => name.replace(/^sym\./, ''));
  const written = Array.from(source.matchAll(/^\w[\w *]*?(\w+)\([^;]*\) \{$/gm), ([, name]) => name);
  expect(written).toEqual(['unseal', 'shines', 'find_light', 'print_light', 'test_lamps', 'main']);
  expect(functions).toEqual(expect.arrayContaining(written));

  const strings = (await read<{ string: string }>('izj')).map(({ string }) => string);
  const lights = Array.from(source.matchAll(/\{ "([a-z ]+)", \d/g), ([, name]) => name);
  expect(lights).toHaveLength(5);
  expect(strings).toEqual(expect.arrayContaining(lights));
  const listed = session.analysis!.strings as { string: string; guess?: true }[];
  expect(listed.slice(0, 2).map(({ string, guess }) => [string, guess])).toEqual([['@8\r@', true], ['/lib64/ld-linux-x86-64.so.2', undefined]]);
  expect(await read('axtj @ sym.test_lamps')).toEqual([]);
  expect(await read('axtj @ sym.unseal')).toHaveLength(1);
  expect(strings.join()).not.toContain('keeper');
  const [sealed] = /^[\da-f]+/.exec(await session.executeCommand('p8 43 @ obj.sealed'))!;
  expect(Buffer.from(sealed, 'hex').map((byte, i) => byte ^ 0x5a + 7 * i).toString()).toBe('the keeper of the last lamp says good night');
});

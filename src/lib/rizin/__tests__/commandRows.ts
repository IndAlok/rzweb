import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { answerNote } from '../../../../mcp/src/commandHelp';
import { openZip } from '../../../../mcp/src/containers/zip';
import { whyUnavailable } from '../../../../mcp/src/unavailable';
import { rowsOf, tryRows, type Row } from '../../../../scripts/command-kit.mjs';
import { stripAnsi } from '../../utils/format';
import { containers, fixtures, runtime, startSession, withEngine } from './engine';

const tests = new URL('../../../../mcp/test/', import.meta.url).pathname;
export const table = JSON.parse(readFileSync(tests + 'commands.json', 'utf8')) as Row[];
const own = readdirSync(tests + 'commands').map(path => ({ path, data: new Uint8Array(readFileSync(`${tests}commands/${path}`)) }));

function hello() {
  const data = readFileSync(runtime + '/plugin-kit.zip');
  const kit = openZip({ size: data.length, read: (at, target) => target.set(data.subarray(at, at + target.length)) });
  const member = [...kit.members()].find(entry => entry?.name === 'hello.so')!;
  return { path: 'hello.so', data: Uint8Array.from(Buffer.concat([...kit.open(member).unpack()].filter(part => part instanceof Uint8Array))) };
}

async function open(file: string, analysisDepth: number) {
  const session = await startSession(undefined, true);
  const path = [`${tests}commands/${file}`, `${tests}programs/${file}`, `${fixtures}/${file}`, `${containers}/${file}`, tests + file].find(existsSync);
  if (!path) throw new Error('No file ' + file);
  await session.open({ name: file.replace(/.*\//, ''), data: new Uint8Array(readFileSync(path)) }, { enableCache: false, analysisDepth, writeMode: true });
  await session.projectFiles({ add: [...own.filter(({ path }) => path !== file), hello()] });
  return async (command: string) => {
    const { output, error, stderr, advice } = await session.executeCommandDetailed(command);
    const log = stripAnsi(stderr ?? '');
    return { output: stripAnsi(output), error, log, advice, note: error || log || advice ? undefined : answerNote(() => session.getCommandCatalog(), command, output) };
  };
}

export const typeRows = (part: number, parts = 4) => withEngine(`every command does what its row in commands.json says, part ${part} of ${parts}`, async () => {
  expect(await tryRows(rowsOf(table, part, parts), open, whyUnavailable)).toEqual([]);
}, 900_000);

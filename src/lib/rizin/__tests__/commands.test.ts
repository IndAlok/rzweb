import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { answerNote } from '../../../../mcp/src/commandHelp';
import { whyUnavailable } from '../../../../mcp/src/unavailable';
import { rowsOf, tryRows, type Row } from '../../../../scripts/command-kit.mjs';
import { filesOf } from '../../../../scripts/command-list.mjs';
import { stripAnsi } from '../../utils/format';
import { containers, fixtures, startSession, withEngine } from './engine';

const tests = new URL('../../../../mcp/test/', import.meta.url).pathname;
const table = JSON.parse(readFileSync(tests + 'commands.json', 'utf8')) as Row[];
const own = readdirSync(tests + 'commands').map(path => ({ path, data: new Uint8Array(readFileSync(`${tests}commands/${path}`)) }));

async function open(file: string, analysisDepth: number) {
  const session = await startSession(undefined, true);
  const path = [`${tests}commands/${file}`, `${fixtures}/${file}`, `${containers}/${file}`, tests + file].find(existsSync);
  if (!path) throw new Error('No file ' + file);
  await session.open({ name: file.replace(/.*\//, ''), data: new Uint8Array(readFileSync(path)) }, { enableCache: false, analysisDepth, writeMode: true });
  await session.projectFiles({ add: own.filter(({ path }) => path !== file) });
  return async (command: string) => {
    const { output, error, stderr, advice } = await session.executeCommandDetailed(command);
    const log = stripAnsi(stderr ?? '');
    return { output: stripAnsi(output), error, log, advice, note: error || log || advice ? undefined : answerNote(session.getCommandCatalog(), command, output) };
  };
}

withEngine('every command does what its row in commands.json says', async () => {
  expect(await tryRows(rowsOf(table), open, whyUnavailable)).toEqual([]);
}, 600_000);

withEngine('every command of the engine has a row, and every row a command', async () => {
  const session = await startSession(undefined, true);
  const names = Object.keys(session.getCommandCatalog()!).map(name => name.trim()), rows = new Set(table.map(({ command }) => command));
  expect(names.filter(name => !rows.has(name))).toEqual([]);
  // the forms of the syntax, such as ~{} and @@f, are no names of the catalog.
  expect([...rows].filter(name => !names.includes(name) && !/^[~@>|]/.test(name))).toEqual([]);
});

it('the help marks the commands that have no place here, and only those', () => {
  const marked = table.filter(({ command, verdict }) => Boolean(whyUnavailable(command)) !== (verdict === 'not here')).map(({ command }) => command);
  expect(marked).toEqual([]);
});

it('docs/commands.md and the counts in the readme and docs/support.md fit commands.json', async () => {
  for (const [path, text] of Object.entries(await filesOf(whyUnavailable))) expect(readFileSync(new URL('../../../../' + path, import.meta.url), 'utf8') === text, path + ': run node scripts/command-list.mjs').toBe(true);
});

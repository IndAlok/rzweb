import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { statements } from '../../../../mcp/src/command';
import { unavailableIn, whyUnavailable } from '../../../../mcp/src/unavailable';
import type { Row } from '../../../../scripts/command-kit.mjs';
import * as toolOptions from '../../../../mcp/src/toolOptions';
import { filesOf, isSyntax } from '../../../../scripts/command-list.mjs';
import { stripAnsi } from '../../utils/format';
import { fixture, fixtures, grown, reference, startSession, withEngine } from './engine';

const tests = new URL('../../../../mcp/test/', import.meta.url).pathname;
const table = JSON.parse(readFileSync(tests + 'commands.json', 'utf8')) as Row[];

async function opened() {
  const session = await startSession(undefined, true);
  await session.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false, analysisDepth: 0 });
  return session;
}

withEngine('every command of the engine has a row, and every row a command', async () => {
  const session = await opened();
  const names = Object.keys(session.getCommandCatalog()!).map(name => name.trim()), rows = new Set(table.map(({ command }) => command));
  const missing = names.filter(name => !rows.has(name));
  const added = new Set(grown && missing.length ? Object.keys(JSON.parse(reference(fixtures + '/tiny', ['?*j'])[0])).map(name => name.trim()) : []);
  expect(missing.filter(name => !added.has(name))).toEqual([]);
  // rizin's help leaves these out.
  const unlisted = ['ecH', 'eco'];
  expect([...rows].filter(name => !names.includes(name) && !isSyntax(name) && !unlisted.includes(name))).toEqual([]);
});

withEngine('every form of the syntax in the help is tried or says why it cannot work here', async () => {
  const session = await opened(), tried = table.map(({ command }) => command);
  for (const [help, sign] of [['~?', '~'], ['@?', ''], ['@@?', ''], ['>?', ''], ['|?', '']]) {
    const lines = stripAnsi((await session.executeCommandDetailed(help)).output).split('Examples:')[0].split('\n').filter(line => line.startsWith('| '));
    const forms = lines.map(line => sign + line.slice(2).replace('<cmd>', '').trim());
    expect(lines.length, help).toBeGreaterThan(2);
    expect(forms.filter(form => !tried.some(name => form === name || form.startsWith(name) && ' <['.includes(form[name.length])) && !unavailableIn('pi 1 ' + form.split(' #')[0].trim())), help).toEqual([]);
  }
});

withEngine('a reason names only commands that exist and can run here', async () => {
  const session = await opened(), catalog = session.getCommandCatalog()!;
  const reasons = new Set([...Object.keys(catalog), 'rizin', ...['ar', 'asm', 'ax', 'bin', 'diff', 'find', 'gg', 'hash', 'run', 'sign'].map(name => 'rz-' + name)].map(whyUnavailable).filter(reason => reason !== undefined));
  const named = [...reasons, unavailableIn('pi 1~..')!, unavailableIn('pi 1 | cat')!, unavailableIn('pi 1 @@t')!].flatMap(reason => [...reason.matchAll(/`([^`]+)`/g)].map(([, text]) => text)).filter(text => /^[^~>@]/.test(text));
  const missing = named.flatMap(text => statements(text)).filter(command => {
    const name = /^(?:\?\S*|[^\s<~=?]+)/.exec(command)![0];
    if (command === name + '?') return !Object.keys(catalog).some(key => key.startsWith(name));
    return command.startsWith('?*') ? false : !(catalog[name] || catalog[name + ' ']) || unavailableIn(command);
  });
  expect(named.length).toBeGreaterThan(20);
  expect(missing).toEqual([]);
});

it('the help marks the commands that have no place here, and only those', () => {
  const marked = table.filter(({ command, verdict }) => Boolean(whyUnavailable(command)) !== (verdict === 'not here')).map(({ command }) => command);
  expect(marked).toEqual([]);
});

it('docs/commands.md and the counts in the readme and docs/support.md fit commands.json', async () => {
  for (const [path, text] of Object.entries(await filesOf(whyUnavailable, toolOptions))) expect(readFileSync(new URL('../../../../' + path, import.meta.url), 'utf8') === text, path + ': run node scripts/command-list.mjs').toBe(true);
});

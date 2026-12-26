import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { statements } from '../../../../mcp/src/command';
import { answerNote } from '../../../../mcp/src/commandHelp';
import { unavailableIn, whyUnavailable } from '../../../../mcp/src/unavailable';
import { stripAnsi } from '../../utils/format';
import { fixture, startSession, withEngine } from './engine';

type Case = { command: string; call: string; sees: string; before?: string[]; after?: string; file?: string };
const cases = JSON.parse(readFileSync(new URL('../../../../mcp/test/typed-commands.json', import.meta.url), 'utf8')) as Case[];
const files = new Set(cases.map(({ file = 'tiny' }) => file));
const pattern = (text: string) => { const [, flags = '', source] = /^(?:\(\?(\w)\))?([\s\S]*)$/.exec(text)!; return new RegExp(source, flags); };

async function open(file: string) {
  const [name, write] = file.split(' ');
  const session = await startSession(undefined, true);
  await session.open({ name, data: name.startsWith('formats/') ? new Uint8Array(readFileSync(new URL('../../../../mcp/test/' + name, import.meta.url))) : fixture(name) }, { enableCache: false, analysisDepth: 2 });
  if (write) await session.setWriteMode(true);
  return session;
}

for (const file of files) withEngine('every command typed on ' + file + ' does what its help says', async () => {
  const session = await open(file), wrong: string[] = [];
  const run = async (command: string) => {
    const { output, error, stderr } = await session.executeCommandDetailed(command);
    const said = [error, /ERROR/.test(stderr ?? '') && stderr].filter(Boolean).join(' ');
    return { text: stripAnsi(output), said, note: !said && answerNote(session.getCommandCatalog(), command, output) };
  };
  for (const { call, sees, before = [], after } of cases.filter(({ file: of = 'tiny' }) => of === file)) {
    for (const command of before) await run(command);
    const answer = await run(call), shown = after ? await run(after) : answer;
    if (answer.said || !pattern(sees).test(shown.text)) wrong.push(`${call}: ${answer.said}${shown.text.slice(0, 200)}`);
    // a command that did something never says that it found nothing.
    if (after && answer.note && !/\$\?/.test(answer.note)) wrong.push(`${call}: ${answer.note}`);
  }
  expect(wrong).toEqual([]);
});

// the terminal and the servers answer these themselves.
const own = /^(?:H|H-|H\+|q!{0,2}|q[yn][yn]|exit)$/;

withEngine('every command of these groups is tried or says why it cannot work here', async () => {
  const session = await open('tiny'), tried = new Set(cases.map(({ command }) => command.trim()));
  const names = Object.keys(session.getCommandCatalog()!).map(name => name.trim()).filter(name => /^(?:[^a-zA-Z/]|[dHPeq])/.test(name) || /^(?:date|diff|echo|env|exit|help)$/.test(name));
  expect(names.filter(name => !tried.has(name) && !own.test(name) && !whyUnavailable(name))).toEqual([]);
});

withEngine('every form of the syntax in the help is tried or says why it cannot work here', async () => {
  const session = await open('tiny'), tried = cases.map(({ command }) => command);
  for (const [help, sign] of [['~?', '~'], ['@?', ''], ['@@?', ''], ['>?', ''], ['|?', '']]) {
    const lines = stripAnsi((await session.executeCommandDetailed(help)).output).split('Examples:')[0].split('\n').filter(line => line.startsWith('| '));
    const forms = lines.map(line => sign + line.slice(2).replace('<cmd>', '').trim());
    expect(lines.length, help).toBeGreaterThan(2);
    expect(forms.filter(form => !tried.some(name => form === name || form.startsWith(name) && ' <['.includes(form[name.length])) && !unavailableIn('pi 1 ' + form.split(' #')[0].trim())), help).toEqual([]);
  }
});

withEngine('a reason names only commands that exist and can run here', async () => {
  const session = await open('tiny'), catalog = session.getCommandCatalog()!;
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

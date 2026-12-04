// writes docs/commands.md and the counts in readme.md and docs/support.md from mcp/test/commands.json.
// npm --prefix mcp run build && node scripts/command-list.mjs [--check]
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const families = [
  [/^a/, 'a, analysis'], [/^p/, 'p, print'], [/^x/, 'x, hexdump'], [/^i/, 'i, about the file'], [/^\//, '/, search'], [/^w/, 'w, write'], [/^y/, 'y, clipboard'],
  [/^o/, 'o, open files and maps'], [/^s/, 's, seek'], [/^b/, 'b, block size'], [/^f/, 'f, flags'], [/^F/, 'F, signatures'], [/^t/, 't, types'], [/^C/, 'C, comments and data marks'],
  [/^z/, 'z, signatures and strings'], [/^e/, 'e, settings'], [/^d/, 'd, debugger'], [/^[vVg]/, 'v V g, visual modes and shellcode'], [/^c/, 'c, compare'], [/^/, 'the others'], [/^$/, 'syntax: filters, addresses, loops, quotes and redirections'],
];
// forms rizin explains in its help but does not list as commands.
export const isSyntax = command => /^(?:[~@>|`";\\[]|(?:#|\$\$|2pi|[2H]>)$)/.test(command);
const familyOf = command => isSyntax(command) ? families.at(-1)[1] : families.find(([names]) => names.test(command))[1];
const shown = ['works', 'needs a step', 'not here', 'open'];
const heads = { open: 'left out' };
const syntax = ({ command }) => isSyntax(command);

const code = text => {
  const fence = text.includes('`') ? '``' : '`', gap = /^`|`$/.test(text) ? ' ' : '';
  return fence + gap + text.replaceAll('|', '\\|').replaceAll('\n', ' ') + gap + fence;
};
const groupBy = (rows, key) => rows.reduce((groups, row) => groups.set(key(row), [...groups.get(key(row)) ?? [], row]), new Map());
const table = (head, rows) => ['| ' + head.join(' | ') + ' |', '|' + ' --- |'.repeat(head.length), ...rows.map(row => '| ' + row.join(' | ') + ' |'), ''].join('\n');

export function countsOf(rows) {
  const commands = new Map();
  for (const row of rows) if (!syntax(row)) commands.set(row.command, row.verdict);
  const count = verdict => [...commands.values()].filter(each => each === verdict).length;
  return { all: commands.size, forms: new Set(rows.filter(syntax).map(({ command }) => command)).size, ...Object.fromEntries(shown.map(verdict => [verdict, count(verdict)])) };
}

export function sentence(rows) {
  const { all, works, open, forms, 'needs a step': step, 'not here': not } = countsOf(rows);
  const written = all.toLocaleString('en'), work = works.toLocaleString('en');
  return `Of ${written} Rizin commands, ${work} work, ${step} need a step that the answer names${open ? ', ' : ' and '}${not} cannot run in a browser and say what to use instead${open ? `, and ${open} are left out` : ''}. ${forms} forms of the syntax work.`;
}

export const toolsOf = (tools, sentenceOf) => Object.entries(tools).filter(([, { options }]) => Object.keys(options).length).flatMap(([tool, { options }]) =>
  ['### ' + tool, '', table(['option', 'what does the same'], Object.keys(options).map(option => [code(option === '=' ? '=N' : '-' + option), sentenceOf(tool, option).replaceAll('|', '\\|')]))]);

export function pageOf(rows, why, tools = []) {
  const of = verdict => rows.filter(row => row.verdict === verdict);
  const groups = families.map(([, name]) => [name, rows.filter(({ command }) => familyOf(command) === name)]).filter(([, each]) => each.length);
  const present = shown.filter(verdict => of(verdict).length);
  const count = (each, verdict) => new Set(each.filter(row => row.verdict === verdict).map(({ command }) => command)).size || '';
  const reasons = groupBy(of('not here'), ({ command }) => why(command));
  const example = ({ call, before = [] }) => [...before, call].map(code).join(', then ');
  return [
    '# commands', '',
    'written by `scripts/command-list.mjs` from `mcp/test/commands.json`. the page, its terminal, the local and the online server type each of these commands in the tests and look at what it answers or changes.', '',
    sentence(rows), '',
    table(['family', ...present.map(verdict => heads[verdict] ?? verdict)], groups.map(([name, each]) => [name, ...present.map(verdict => count(each, verdict))])),
    '## needs a step', '',
    table(['command', 'what the answer names', 'after it'], of('needs a step').map(row => [code(row.command), row.step.replaceAll('|', '\\|'), example(row)])),
    '## not here', '',
    table(['commands', 'why, and what does the same'], [...reasons].map(([reason, each]) => [each.map(({ command }) => code(command)).join(' '), reason.replaceAll('|', '\\|')])),
    ...tools.length ? ['## options of the programs of rizin', '', 'the programs themselves cannot be started here. typed with an option, each is answered with the sentence of that option.', '', ...tools] : [],
    ...rows.some(({ only }) => only) ? ['## only in the page', '', table(['commands', 'why'], [...groupBy(rows.filter(({ only }) => only), ({ reason }) => reason)].map(([reason, each]) => [each.map(({ command }) => code(command)).join(' '), reason]))] : [],
    ...of('open').length ? ['## left out', '', [...groupBy(of('open'), ({ reason }) => reason)].map(([reason, each]) => `${reason}\n\n${each.map(({ command }) => code(command)).join(' ')}\n`).join('\n')] : [],
    '## works', '',
    'an example of each. the last column names the command that shows what it changed.', '',
    ...groups.map(([name, each]) => [name, each.filter(({ verdict }) => verdict === 'works')]).filter(([, each]) => each.length).flatMap(([name, each]) =>
      ['### ' + name, '', table(['command', 'example', 'seen with'], each.map(row => [code(row.command), row.call ? example(row) : row.reason, row.after ? code(row.after) : '']))]),
  ].join('\n').trimEnd() + '\n';
}

export function withSentence(page, rows, name) {
  const place = /(?<=<!-- commands -->)[\s\S]*?(?=<!-- \/commands -->)/;
  if (!place.test(page)) throw new Error(name + ' has no place for the counts of the commands.');
  return page.replace(place, () => sentence(rows));
}

export async function filesOf(why, { tools, sentenceOf }) {
  const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
  const rows = JSON.parse(await read('mcp/test/commands.json'));
  return { 'docs/commands.md': pageOf(rows, why, toolsOf(tools, sentenceOf)), ...Object.fromEntries(await Promise.all(['README.md', 'docs/support.md'].map(async path => [path, withSentence(await read(path), rows, path)]))) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { whyUnavailable } = await import('../mcp/dist/unavailable.js');
  for (const [path, text] of Object.entries(await filesOf(whyUnavailable, await import('../mcp/dist/toolOptions.js')))) {
    const file = new URL('../' + path, import.meta.url);
    if (await readFile(file, 'utf8').catch(() => '') === text) continue;
    if (process.argv.includes('--check')) {
      console.error(path + ' does not fit mcp/test/commands.json. Run node scripts/command-list.mjs');
      process.exitCode = 1;
    } else await writeFile(file, text);
  }
}

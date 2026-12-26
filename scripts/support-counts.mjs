// writes the counts of the comparison with native rizin into docs/support.md. with --check it only says whether they fit.
// node scripts/support-counts.mjs [--check] <inventory of stock> [<inventory of jsdec>], inventory.bin or inventory.json
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const parts = [
  ['commands', id => id.startsWith('session/command.')], ['settings', id => id === 'session/setting'],
  ['processors', id => id === 'session/architecture'], ['plug-ins', id => id.startsWith('session/plugin.')],
  ['data files', id => id.startsWith('distribution/')], ['programs such as rz-bin', id => id === 'cli/tools'], ['all', () => true],
];
const states = ['verified', 'partial', 'unverified', 'unsupported'];

export function countsOf(reports) {
  return [
    `| variant, engine | part | ${states.join(' | ')} |`, '| --- | --- |' + ' --- |'.repeat(states.length),
    ...reports.flatMap(({ variant, build, coverage }) => parts.map(([name, holds]) => {
      const rows = Object.entries(coverage).filter(([id]) => holds(id)).map(([, row]) => row);
      return `| ${variant}, \`${build.slice(0, 8)}\` | ${name} | ${states.map(state => rows.reduce((sum, row) => sum + row[state], 0)).join(' | ')} |`;
    })), '',
  ].join('\n');
}

export function withCounts(page, table) {
  const place = /(?<=\n)\| variant, engine \|.*\n(?:\|.*\n)+/;
  if (!place.test(page)) throw new Error('docs/support.md has no table that begins with "variant, engine".');
  return page.replace(place, () => table);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2).filter(word => word !== '--check');
  if (!files.length) throw new Error('Name the inventory of the engine.');
  const reports = await Promise.all(files.map(async file => {
    const data = await readFile(file);
    return JSON.parse(data[0] === 0x1f ? gunzipSync(data) : data);
  }));
  const doc = new URL('../docs/support.md', import.meta.url);
  const page = await readFile(doc, 'utf8');
  const next = withCounts(page, countsOf(reports));
  if (process.argv.includes('--check')) {
    if (next !== page) {
      console.error('The counts in docs/support.md belong to another engine. Run node scripts/support-counts.mjs ' + files.join(' '));
      process.exitCode = 1;
    }
  } else await writeFile(doc, next);
}

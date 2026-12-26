import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');
const pages = ['README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'mcp/README.md', 'docs/commands.md', 'docs/design.md', 'docs/relay.md', 'docs/reproduce.md', 'docs/server.md', 'docs/support.md'];
const anchors = (text: string) => [...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) => title.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/ /g, '-'));

it('every link, script and command in the documentation leads somewhere', () => {
  const missing: string[] = [];
  for (const page of pages) {
    const text = read(page);
    const folder = join(page, '..');
    for (const [, link] of text.matchAll(/\]\((?!https?:|mailto:)([^)\s]+)\)/g)) {
      const [file, anchor] = link.split('#');
      const target = file ? join(folder, file) : page;
      // the public branch has no plan of the port.
      if (target.startsWith('docs/port/') && !existsSync('docs/port')) continue;
      if (!existsSync(target)) missing.push(`${page}: ${link}`);
      else if (anchor && !anchors(read(target)).includes(anchor)) missing.push(`${page}: ${link}`);
    }
    for (const [name] of text.matchAll(/(?<![\w./-])scripts\/[\w.-]+\.\w+/g)) if (!existsSync(name)) missing.push(`${page}: ${name}`);
    const known = { ...JSON.parse(read('package.json')).scripts, ...JSON.parse(read('mcp/package.json')).scripts };
    for (const [, name] of text.matchAll(/npm run (?!-)([\w:-]+)/g)) if (!known[name]) missing.push(`${page}: npm run ${name}`);
  }
  expect(missing).toEqual([]);
});

it('every tested row of the support table names suites and samples that exist', () => {
  const samples = process.env.RZWEB_FIXTURES && process.env.RZWEB_CONTAINERS
    ? [...readdirSync(process.env.RZWEB_FIXTURES), ...readdirSync(process.env.RZWEB_CONTAINERS)] : undefined;
  // those that only the comparison of rzwasi has.
  const elsewhere = ['test-profile.sh', 'follow.py', 'test-start.cjs', 'kinds', 'targets', 'mcp/test'];
  const suites = readFileSync('scripts/run-suites.py', 'utf8');
  const missing: string[] = [];
  for (const row of read('docs/support.md').split('\n').filter(line => /\| (tested|partly) \|/.test(line))) {
    const how = row.split(/\| (?:tested|partly) \|/)[1];
    if (/\| tested \|/.test(row) && how.replace(/\W/g, '') === '') missing.push(row);
    for (const [, name] of how.matchAll(/`([^`]+)`/g)) {
      if (elsewhere.includes(name) || existsSync(`scripts/test-${name}.mjs`) || suites.includes(`${name}={`)) continue;
      if (samples ? !samples.includes(name) : !/\.\w+$|^(tiny|elf32|debug-pie|stripped|universal)$/.test(name)) missing.push(name);
    }
  }
  expect(missing).toEqual([]);
});

it('every message in the lists of problems is one that the program says', () => {
  const sources = ['src', 'mcp/src', 'scripts', 'public', 'vite.config.ts'].flatMap(place => place.endsWith('.ts') ? [read(place)]
    : readdirSync(place, { recursive: true }).map(String).filter(name => /\.([jt]sx?|mjs|py|sh)$/.test(name) && !/test/i.test(name)).map(name => read(join(place, name))))
    .join('\n').replace(/\s+/g, ' ');
  const missing: string[] = [];
  let count = 0;
  for (const page of ['README.md', 'mcp/README.md']) {
    const list = /\| message \| cause and what to do \|\n\| --- \| --- \|\n((?:\|.*\n)+)/.exec(read(page))![1];
    for (const [, message] of list.matchAll(/^\| `([^`]+)`/gm)) {
      count++;
      if (!sources.includes(message)) missing.push(`${page}: ${message}`);
    }
  }
  expect(missing).toEqual([]);
  expect(count).toBeGreaterThan(10);
});

it('the readme of the local server names every tool', () => {
  const text = read('mcp/README.md');
  const names = [...read('mcp/src/tools.ts').matchAll(/^ {4}'([a-z]+(?:_[a-z]+)+|decompile|disasm|xrefs|checksum|command)',$/gm)].map(([, name]) => name);
  expect(names.length).toBeGreaterThan(40);
  expect(names.filter(name => !text.includes('`' + name + '`'))).toEqual([]);
});

it('the tables of the online server list every setting with its default', () => {
  const shape = /const shape = ([\s\S]*?)\n}\);/.exec(read('mcp/src/host/config.ts'))![1];
  const limits = [...shape.matchAll(/^ {4}(\w+): .*\.default\((\d+)\),$/gm)].map(([, name, value]) => [name, value]);
  const listed = [...read('docs/server.md').matchAll(/^\| (`\w+`(?:, `\w+`)*) \| ([\d, ]+) \|/gm)]
    .flatMap(([, names, values]) => names.split(', ').map((name, at) => [name.slice(1, -1), values.split(', ')[at]])).filter(([name]) => name !== 'listen');
  expect(limits.length).toBeGreaterThan(20);
  expect(listed.sort()).toEqual(limits.sort());
  const keys = [...shape.matchAll(/^ {2}(\w+): /gm)].map(([, name]) => name);
  expect(keys.filter(name => !read('docs/server.md').includes('| `' + name + '` |'))).toEqual([]);
});

if (existsSync('docs/port')) it('every proof of a finding and of the plan names a test that exists', () => {
  const tests = ['src', 'mcp/test', 'scripts'].flatMap(place => readdirSync(place, { recursive: true }).map(String)
    .filter(name => /^test[-_].*\.(mjs|py)$|\.test\.(tsx?|mjs)$|^exchange\.mjs$/.test(name.split('/').at(-1)!)).map(name => join(place, name)));
  const missing: string[] = [];
  const findings = read('docs/port/findings.md').split('\n').filter(line => /^\| P\d/.test(line));
  const plan = read('docs/port/README.md');
  const states = plan.split('\n').filter(line => /^\| [^|]+ \| (complete|partial) \|/.test(line));
  for (const row of [...findings, ...states]) {
    let from: string[] | null = [];
    for (const [, file, name] of row.split(' | ').at(-1)!.matchAll(/`([^`]+\.\w+)`|"([^"]+)"/g)) {
      // the tests of the engine are in the other repository.
      if (file) from = file.startsWith('rzwasi/') ? null : tests.filter(path => path.endsWith('/' + file));
      if (from && (file ? !from.length : !from.some(path => read(path).replaceAll("\\'", "'").includes(name)))) missing.push(`${row.split(' | ')[0].slice(2)}: ${file ?? name}`);
    }
  }
  expect(missing).toEqual([]);
  expect(findings.length).toBe(27);
  const partial = states.filter(row => row.includes(' | partial | '));
  expect(plan).toContain(`the ${states.length} entries of this plan`);
  expect(plan).toContain(`${states.length - partial.length} are complete, ${partial.length} partial. with a half for a partial one that is ${states.length - partial.length / 2} of ${states.length}`);
  expect(partial.filter(row => !row.split(' | ')[2].trim())).toEqual([]);
});

// adds the mcp tools, the views and the project file of the page to the inventory of rzwasi, with the tests that use them.
// node scripts/inventory.mjs <inventory.json> <log of the mcp tests> [logs of the page suites…]
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);

// the names of the tests in a file, each with its code. a name that is put together counts by its first words.
export function testsOf(text) {
  const starts = [...text.matchAll(/(?<![.\w])(?:test|check)\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\$]|\\.|\$(?!\{))*)(`|\$\{))(\s*\+)?/g)];
  return starts.map((start, i) => ({
    name: (start[1] ?? start[2] ?? start[3]).replace(/\\(.)/g, '$1'), open: start[4] === '${' || !!start[5],
    code: text.slice(start.index, starts[i + 1]?.index),
  })).filter(({ name }) => name);
}

// what the log of a run says about each test. the page suites add the time, or what went wrong.
export function resultsOf(log, tests) {
  const names = [...tests].sort((a, b) => b.name.length - a.name.length);
  const found = new Map();
  for (const line of log.split('\n')) {
    const [, failed, said] = line.match(/^\s*(not )?ok (?:\d+ - )?(.*?)(?: \([\d.]+ m?s\)(?:: .*)?)?\s*$/) ?? [];
    if (!said || /# (SKIP|TODO)/i.test(said)) continue;
    const plain = said.replace(/\\(.)/g, '$1');
    const title = names.find(({ name, open }) => plain === name || open && plain.startsWith(name) || failed && plain.startsWith(name + ': '))?.name;
    if (title && (failed || !found.has(title))) found.set(title, !failed);
  }
  return found;
}

export function clientItem(row, suite, pattern, tests, results, build) {
  const using = tests.filter(({ name, code }) => results.has(name) && pattern.test(code));
  const checks = [...new Set(using.map(({ name }) => name))].map(name => ({ suite, assertion: name, status: results.get(name) ? 'equal' : 'different' }));
  const failed = checks.filter(({ status }) => status === 'different');
  const [status, reason] = failed.length ? ['regression', failed.length + ' of ' + checks.length + ' tests that use it failed']
    : checks.length ? ['verified', checks.length === 1 ? 'The test that uses it passed' : 'All ' + checks.length + ' tests that use it passed']
      : ['unverified', 'No test that uses it ran for this report'];
  return {
    ...row, owner: 'rzweb', status, reason, ...status === 'verified' ? { lastPassingBuild: build } : { review: '0.10.0' }, ...checks.length ? { checks } : {},
  };
}

export function count(items) {
  const coverage = {};
  for (const row of Object.values(items)) {
    const counts = coverage[row.interface + '/' + row.family] ??= { verified: 0, partial: 0, unverified: 0, unsupported: 0, regression: 0, applicable: 0 };
    counts[row.status]++;
    if (row.status !== 'unsupported') counts.applicable++;
  }
  return coverage;
}

const words = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function sources(folder, pattern) {
  const files = (await readdir(new URL(folder, root))).filter(name => pattern.test(name));
  return (await Promise.all(files.map(name => readFile(new URL(folder + name, root), 'utf8')))).flatMap(testsOf);
}

async function main([path, mcpLog, ...pageLogs]) {
  if (!mcpLog) throw new Error('Usage: node scripts/inventory.mjs INVENTORY MCP_LOG [PAGE_LOG …]');
  const inventory = JSON.parse(await readFile(path, 'utf8'));
  const [mcpTests, pageTests] = [await sources('mcp/test/', /\.test\.mjs$/), await sources('scripts/', /^test-.*\.mjs$/)];
  // the page names this view after the decompiler that the engine has, and the tests of the assistant open it with its key.
  for (const test of pageTests) test.code = test.code.replaceAll('listingName()', "'Decompiler'").replaceAll('fresh()', "openView('Assistant')");
  const read = async (logs, tests) => resultsOf((await Promise.all(logs.map(log => readFile(log, 'utf8')))).join('\n'), tests);
  const [mcp, page] = [await read([mcpLog], mcpTests), await read(pageLogs, pageTests)];
  if (!mcp.size) throw new Error('No test results in ' + mcpLog);
  const tools = [...(await readFile(new URL('mcp/src/tools.ts', root), 'utf8')).matchAll(/^ {2}tool\(\s*'(\w+)'/gm)].map(([, name]) => name);
  const views = [...(await readFile(new URL('src/lib/views.ts', root), 'utf8')).matchAll(/\{ id: '(\w+)', title: '([^']+)'(?:, alias: '([^']+)')?/g)];
  if (!tools.length || !views.length) throw new Error('The lists of tools and views are not where they were');
  const { items, build } = inventory;
  for (const name of tools) {
    items['mcp/' + name] = clientItem({ family: 'tools', interface: 'mcp' }, 'mcp', new RegExp(`['"\`]${name}['"\`]`), mcpTests, mcp, build);
  }
  for (const [, id, ...titles] of views) {
    const names = titles.filter(Boolean).map(words).join('|');
    items['view/' + id] = clientItem({ family: 'views', interface: 'page' }, 'page', new RegExp(`\\b(?:view|panel|openView|openPanel)\\(['"](?:${names})['"]`), pageTests, page, build);
  }
  items['project/rzwebprj'] = clientItem({ family: 'project', interface: 'mcp' }, 'mcp', /rzwebprj/, mcpTests, mcp, build);
  inventory.coverage = count(items);
  await writeFile(path, JSON.stringify(inventory) + '\n');
  for (const [name, counts] of Object.entries(inventory.coverage)) {
    if (/^(mcp|page)\//.test(name)) console.log(name + ': ' + Object.entries(counts).filter(([, n]) => n).map(([status, n]) => n + ' ' + status).join(', '));
  }
  // without the logs of the page nothing is known about its views.
  const open = pageLogs.length ? Object.entries(items).filter(([, { owner, status }]) => owner === 'rzweb' && status !== 'verified') : [];
  for (const [name, { status, reason }] of open) console.error(`${name} is ${status}: ${reason}`);
  if (open.length) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));

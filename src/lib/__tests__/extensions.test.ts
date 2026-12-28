import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createTemporaryScript } from '../../stores/scriptStore';
import { displayCell } from '../rizin/tableData';
import { editScript, frameSource, isExtension, readHeader, readResult, runExtension, type Extension } from '../extensions';

const lines = { extension: 'Names', version: '1.2', api: '1', kind: 'panel' };
const header = (change: Record<string, string | null> = {}) => Object.entries({ ...lines, ...change })
  .flatMap(([key, value]) => value === null ? [] : `// @${key} ${value}`).join('\n');

it('reads the header of an extension', () => {
  expect(readHeader(header() + '\nreturn 1;')).toEqual({ name: 'Names', version: '1.2', kind: 'panel', access: [], seconds: 10, megabytes: 4 });
  expect(readHeader('\n//   my own words\n//@access edits,  records\n' + header({ kind: 'exporter', seconds: '60', megabytes: '64' }) + '\n// more words')).toEqual({
    name: 'Names', version: '1.2', kind: 'exporter', access: ['records', 'edits'], seconds: 60, megabytes: 64,
  });
});

it('takes only the first comment for a header', () => {
  for (const source of ['', 'rz.log(1)', '// @ts-check\nrz.log(1)', 'rz.log(1)\n// @extension Late', '// words\u2028rz.log(1)\n// @extension Late', '/* @extension Block */', '// name@extension.org'])
    expect(isExtension(source), source).toBe(false);
  expect(isExtension('// words\n\n// @extension Names\nreturn 1')).toBe(true);
  expect(readHeader(header() + '\nreturn 1;\n// @seconds 60').seconds).toBe(10);
});

it('reads the start of any text without a pause', () => {
  const before = performance.now();
  expect(isExtension('\n'.repeat(20000) + '// words')).toBe(false);
  expect(isExtension('\n'.repeat(20000) + '  // @extension Names')).toBe(true);
  expect(performance.now() - before).toBeLessThan(1000);
});

it.for([
  [{ extension: '' }, 'Write 1 to 60 visible characters after @extension.'],
  [{ extension: 'x'.repeat(61) }, 'Write 1 to 60 visible characters after @extension.'],
  [{ extension: 'Names\u202e' }, 'Write 1 to 60 visible characters after @extension.'],
  [{ version: null }, 'Write 1 to 20 visible characters after @version.'],
  [{ api: null }, 'Write 1 to 9 visible characters after @api.'],
  [{ api: '2' }, 'This extension needs version 2 of the script calls. This app has version 1.'],
  [{ kind: 'table' }, 'Write panel or exporter after @kind.'],
  [{ access: 'records, commands' }, 'There is no access named commands. Choose from records, listing, bytes, edits.'],
  [{ seconds: '61' }, 'Write a number from 1 to 60 after @seconds.'],
  [{ seconds: '0.5' }, 'Write a number from 1 to 60 after @seconds.'],
  [{ megabytes: 'all' }, 'Write a number from 1 to 64 after @megabytes.'],
  [{ url: 'x' }, 'Unknown header line @url. Use @extension, @version, @api, @kind, @access, @seconds, @megabytes.'],
] as [Record<string, string | null>, string][])('refuses the header line %o', ([change, message]) => {
  expect(() => readHeader(header(change))).toThrow(message);
});

it('brings samples that can be read', () => {
  const samples = createTemporaryScript().getState().scripts.filter(({ content }) => isExtension(content));
  expect(samples.map(({ content }) => readHeader(content).kind)).toEqual(['panel', 'exporter']);
  for (const { content } of samples) expect(() => new Function(`async () => { ${content}\n}`)).not.toThrow();
});

it('refuses a line that is there twice', () => {
  expect(() => readHeader(header() + '\n// @access records\n// @access edits')).toThrow('The header has two lines with @access.');
});

it('reads the table of a panel', () => {
  const kinds = ['address', 'file', 'number', 'text'];
  const result = readResult('panel', {
    columns: [...kinds.map(kind => ({ title: kind, kind })), 'other'],
    rows: [['0x401000', 16, 5, -0.5, { at: 1n, bytes: new Uint8Array([1, 255]) }], [18446744073709551615n, '32', 0n, true, undefined], [null, '', undefined]],
  });
  if (!('rows' in result)) throw Error('no table');
  expect(result.rows.map(row => result.columns.map(column => displayCell(column, row)))).toEqual([
    ['0x401000', '0x10', '5', '-0.5', '{"at":"0x1","bytes":"01ff"}'], [null, '0x20', '0', 'true', null], [null, null, null, null, null],
  ]);
});

it('takes text and bytes for the file of an exporter', () => {
  expect(readResult('exporter', { name: '../a:b\u202e.txt', content: 'é' })).toEqual({ name: '.._a_b_.txt', content: new Uint8Array([0xc3, 0xa9]) });
  expect(readResult('exporter', { name: '\u{1f6b2}\ud83d?', content: '' })).toMatchObject({ name: '\u{1f6b2}_' });
  expect(readResult('exporter', { name: 'a', content: new Uint8Array([0, 1]) })).toEqual({ name: 'a', content: new Uint8Array([0, 1]) });
});

const panel = 'A panel returns { columns, rows }, with a title for each column and a list of values for each row.';
const exporter = 'An exporter returns { name, content }, where content is text or a Uint8Array.';
it.for([
  ['panel', undefined, panel],
  ['panel', { name: 'a', content: 'b' }, panel],
  ['panel', { columns: [], rows: [] }, panel],
  ['panel', { columns: ['a'], rows: ['b'] }, panel],
  ['panel', { columns: [{ title: 'a', kind: 'link' }], rows: [] }, 'A column is a title, or { title, kind } where kind is address, file, number, text.'],
  ['panel', { columns: ['a', { title: 'a' }], rows: [] }, 'Two columns have the same title.'],
  ['panel', { columns: Array.from({ length: 101 }, (_, i) => 'column ' + i), rows: [] }, 'A panel can have up to 100 columns.'],
  ['panel', { columns: [{ title: 'size', kind: 'number' }], rows: [[1], [-1]] }, 'Row 2 has -1 under “size”. A column of kind number takes whole numbers from 0, or hex like 0x401000.'],
  ['panel', { columns: [{ title: 'at', kind: 'address' }], rows: [['0x10; wx 90']] }, 'Row 1 has 0x10; wx 90 under “at”.'],
  ['exporter', undefined, exporter],
  ['exporter', { name: ' ', content: 'a' }, exporter],
  ['exporter', { name: 'a', content: 5 }, exporter],
] as ['panel' | 'exporter', unknown, string][])('refuses from a %s the result %o', ([kind, value, message]) => {
  expect(() => readResult(kind, value)).toThrow(message);
});

it('hands the edits of an extension over as data', () => {
  const calls: unknown[] = [];
  const rz = new Proxy({}, { get: (_, name) => (...args: unknown[]) => calls.push([name, ...args]) });
  const value = '"); rz.cmd("oo+\n\u2028';
  new Function('rz', editScript(readHeader(header()), [{ kind: 'comment', address: '0x10', value }, { kind: 'function', address: '0x20', value: 'name' }]))(rz);
  expect(calls).toEqual([['comment', '0x10', value], ['rename', '0x20', 'name']]);
});

it('names the frame of an extension in the content policy of the guide', () => {
  const [, script] = /<script>([^]*)<\/script>/.exec(frameSource)!;
  expect(readFileSync('docs/guide.md', 'utf8')).toContain(`'sha256-${createHash('sha256').update(script).digest('base64')}'`);
});

it('says when the site does not allow extensions', async () => {
  vi.stubGlobal('Function', function () { throw new EvalError('refused'); });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const host = { call: async () => null, logs: [], signal: new AbortController().signal };
  await expect(runExtension({} as Extension, '', host)).rejects.toThrow('This site does not allow extensions');
});

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import postcss from 'postcss';
import { afterEach, expect, it } from 'vitest';
import config from '../../../vite.config';
import { checkSyntax } from '../../../scripts/check-syntax.mjs';
import cssFallbacks from '../../../scripts/css-fallbacks.mjs';

const folders: string[] = [];
afterEach(async () => { for (const root of folders.splice(0)) await rm(root, { recursive: true }); });

async function check(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-syntax-'));
  folders.push(root);
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text);
  }
  return checkSyntax(root).then(() => [], error => String(error.message).split('\n').slice(1).map(line => line.split(':')[0]));
}

it('reads what the oldest browsers read', async () => {
  expect(await check({
    'assets/page.js': `export default (a => a?.b ?? 1n)(/(?<year>\\d+)\\(\\?<=/su); import('./other.js').catch(() => {}); import.meta.url;`,
    'assets/letters.js': `/^[^\\p{C}]+$/u; /[\\p{Cc}\\p{Cs}]|[\\u{10000}-\\u{10ffff}]/gu; /[\\p{Cn}\\p{Co}]/u;`,
    'offline.js': `with (self) { try { run() } catch { new RegExp('(?<name>a)') } }`,
    'index.html': `<script src="/theme.js"></script><script>document.title ||'';</script>`,
  })).toEqual([]);
});

it('names every script that the oldest browsers cannot read', async () => {
  const newer = {
    'assets/assign.js': 'a ||= b;', 'assets/block.js': 'class A { static {} }', 'assets/field.js': 'class A { b = 1 }',
    'assets/private.js': 'class A { #b() {} }', 'assets/number.js': '1_000;', 'assets/indices.js': '/a/d;', 'assets/await.js': 'await a; export {};',
    'assets/star.js': `export * as a from './b.js';`, 'assets/behind.js': '/(?<=a)b/;', 'assets/moved.js': `new RegExp('(?<!a)b');`,
    'assets/half.js': '/[\\p{Cn}\\p{Cs}]/u;',
    'index.html': '<script></script><script>a &&= b</script>',
  };
  expect(await check(newer)).toEqual(Object.keys(newer).sort());
});

it('builds the page and its workers for the oldest browsers', () => {
  expect(config.build?.target).toEqual(['es2020', 'chrome87', 'firefox78', 'safari14.1']);
});

it('gives the page and every worker first what their browser lacks', async () => {
  const source = resolve(import.meta.dirname, '../..');
  const scripts = ['main.tsx', ...(await readdir(source, { recursive: true })).filter(name => name.endsWith('.worker.ts'))];
  expect(scripts.length).toBeGreaterThan(3);
  for (const name of scripts) expect.soft(await readFile(join(source, name), 'utf8'), name).toMatch(/^import '\.\.?\/(lib\/)?compat';/);
  // the build drops a bare import unless package.json lists it in sideEffects.
  const { sideEffects } = JSON.parse(await readFile(resolve(source, '../package.json'), 'utf8'));
  expect(sideEffects).toContain('src/lib/compat.ts');
});

const flat = (text: string) => text.replace(/\s+/g, ' ').replace(/ ?([{}]) ?/g, '$1');
const css = (text: string) => flat(postcss([cssFallbacks]).process(text, { from: undefined }).css);

it('gives a window height to browsers without the visible one', () => {
  expect(css('.a { max-height: min(90dvh, 10px) }')).toBe(flat('.a { max-height: min(90vh, 10px); max-height: min(90dvh, 10px) }'));
  const own = flat('.a { height: calc(100vh - 1px); height: calc(100dvh - 1px) }');
  expect(css(own)).toBe(own);
  const measured = css('.a { height: calc(var(--window, 100vh) - var(--b)); height: calc(100dvh - var(--b)) }');
  expect(measured).toBe(flat(`.a { height: calc(var(--window, 100vh) - var(--b)) }
    @supports (height: 100dvh) { .a { height: calc(100dvh - var(--b)) } }`).trim());
  expect(css('.a { height: calc(100vh - var(--b)); height: calc(100dvh - var(--b)); color: red }')).toBe(flat(`.a { height: calc(100vh - var(--b)); color: red }
    @supports (height: 100dvh) { .a { height: calc(100dvh - var(--b)) } }`).trim());
});

it('keeps a rule whose other selectors an old browser does not know', () => {
  expect(css('button, input:where([type="a"], .b) { color: red }')).toBe(flat(`
    button { color: red }
    input:where([type="a"], .b) { color: red }
    @supports not selector(:is(a)) { input[type="a"], input.b { color: red } }`).trim());
  expect(css('@media print { :is(.a, .b:not(.c)) * { color: red } }')).toBe(flat(`@media print {
    :is(.a, .b:not(.c)) * { color: red }
    @supports not selector(:is(a)) { .a *, .b:not(.c) * { color: red } } }`));
  expect(css('[hidden]:where(:not([hidden="until-found"])) { color: red }')).toContain('{[hidden]:not([hidden="until-found"]){color: red}}');
});

it('shows the keyboard focus where only :focus is known', () => {
  const name = '.focus-visible\\:b';
  expect(css(`${name}:focus-visible { color: red }`)).toBe(flat(
    `${name}:focus-visible { color: red } @supports not selector(:focus-visible) { ${name}:focus { color: red } }`));
});

it('measures the window where a pane cannot be measured', () => {
  expect(css('@container side (max-width: 480px) { .a { display: none } }')).toBe(flat(`
    @container side (max-width: 480px) { .a { display: none } }
    @supports not (container-type: inline-size) { @media (max-width: 480px) { .a { display: none } } }`).trim());
});

it('breaks long names where no line break fits', () => {
  expect(css('.a { overflow-wrap: anywhere }')).toBe(flat(
    '.a { overflow-wrap: anywhere } @supports not (overflow-wrap: anywhere) { .a { word-break: break-word } }'));
});

it('tells a browser that cannot run the engine what is missing, and stops there', async () => {
  const page = await readFile('index.html', 'utf8');
  const script = await readFile('public/start.js', 'utf8');
  expect(/<script[^>]*>/.exec(page)![0]).toBe('<script src="/start.js">');
  const shown = (change: string, userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', touch = {}) => {
    const written: string[] = [];
    runInNewContext(change + script, { window: { addEventListener() {} }, document: { write: (text: string) => written.push(text), ...touch }, navigator: { userAgent }, WebAssembly, Uint8Array });
    return written.join('');
  };
  expect(shown('')).toBe('');
  for (const off of ['WebAssembly = undefined;', 'delete WebAssembly;']) expect(shown(off)).toMatch(/<p[^>]*>[^<.]*WebAssembly[^<.]*turned off[^<.]*\.<\/p><plaintext/);
  const older = ['String.prototype.replaceAll = undefined;', 'WebAssembly = { validate: () => false };', 'WebAssembly = String.prototype.replaceAll = undefined;'];
  for (const old of older) expect(shown(old)).toMatch(/<p[^>]*>[^<]*Chrome 87, Firefox 78, Safari 14\.1[^<]*\.<\/p><plaintext/);
  expect(shown(older[0], 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_4 like Mac OS X)', { ontouchend: null })).toMatch(/<p[^>]*>This browser is too old for RzWeb: update this device to iOS 14\.5 or newer\.<\/p><plaintext/);
});

import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { parse } = createRequire(require.resolve('eslint'))('espree');

function read(text) {
  const tree = sourceType => parse(text, { ecmaVersion: 2020, sourceType, loc: true });
  try {
    return tree('module');
  } catch (error) {
    try { return tree('script'); } catch { throw error; }
  }
}

const text = node => node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;

// es2020 has both, but safari reads no lookbehind before 16.4 and firefox no named star export before 80.
function* newer(node) {
  if (node.type === 'ExportAllDeclaration' && node.exported) yield [node, 'export * as'];
  const pattern = node.regex?.pattern
    ?? (/^(New|Call)Expression$/.test(node.type) && node.callee.name === 'RegExp' ? text(node.arguments[0]) : undefined);
  if (/(^|[^\\])(\\\\)*\(\?<[=!]/.test(pattern ?? '')) yield [node, 'a regular expression that looks behind'];
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) if (typeof child?.type === 'string') yield* newer(child);
  }
}

// fails for every built script that one of the oldest supported browsers cannot read.
export async function checkSyntax(root, files = /\.(js|html)$/) {
  const found = [];
  for (const name of (await readdir(root, { recursive: true })).sort()) {
    if (!files.test(name)) continue;
    const file = await readFile(join(root, name), 'utf8');
    const scripts = name.endsWith('.js') ? [file] : [...file.matchAll(/<script\b[^>]*>([^]*?)<\/script>/g)].map(([, code]) => code);
    for (const script of scripts) {
      try {
        for (const [{ loc: { start } }, what] of newer(read(script))) found.push(`${name}:${start.line}:${start.column + 1} ${what}`);
      } catch (error) {
        if (error.lineNumber === undefined) throw error;
        const near = script.split('\n')[error.lineNumber - 1].slice(Math.max(0, error.column - 30), error.column + 30);
        found.push(`${name}:${error.lineNumber}:${error.column} ${error.message}: ${near}`);
      }
    }
  }
  if (found.length) throw new Error('The oldest supported browsers cannot read these scripts:\n' + found.join('\n'));
}

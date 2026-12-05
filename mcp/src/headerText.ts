// rizin's parser has no preprocessor, so headers are joined into plain declarations.
import { ToolError } from './toolError.js';

export interface HeaderFile {
  name: string;
  text: string;
}

export interface JoinedHeaders {
  source: string;
  places: string[];
  leftOut: string[];
}

const maxSpent = 1_000_000;
const maxDepth = 32;
const baseName = (path: string) => path.split(/[\\/]/).pop();

// comments become spaces to keep line numbers. an unterminated one stays for the parser to report.
export const blankComments = (source: string) => source.replace(
  /"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\/\*[^]*?(?:\*\/|$)|\/\/.*/g,
  text => /^\/(?:\/|\*[^]*\*\/$)/.test(text) ? text.replace(/[^\n]/g, ' ') : text,
);

export const closeGaps = (source: string) => source.replace(/(?:[ \t]*\n){3,}|[ \t]+/g, gap => gap.includes('\n') ? '\n\n' : gap).trim() + '\n';

export function joinHeaders(files: HeaderFile[]): JoinedHeaders {
  const texts = new Map(files.map(({ name, text }) => [name, blankComments(text).split(/\r?\n/)]));
  if (texts.size < files.length) throw new ToolError('invalid-argument', 'Two of the files have the same name.');
  const find = (path: string) => {
    if (texts.has(path)) return path;
    const [name, ...others] = [...texts.keys()].filter(name => baseName(name) === baseName(path));
    return others.length ? undefined : name;
  };
  const shortened = (name: string) => name.length > 200 ? name.slice(0, 200) + '\u2026' : name;
const includeOf = (line: string) => /^\s*#\s*include\s*(["<])([^">]+)[">]\s*$/.exec(line);

  const macros = new Map<string, { body: string; call: boolean }>();
  // whether these are defined is up to the files. other names depend on a compiler.
  const own = new Set(['__cplusplus']);
  const included = new Set<string>();
  for (const line of [...texts.values()].flat()) {
    const name = /^\s*#\s*define\s+(\w+)/.exec(line)?.[1];
    if (name) own.add(name);
    const file = find(includeOf(line)?.[2] ?? '');
    if (file !== undefined) included.add(file);
  }

  const out: string[] = [];
  const places: string[] = [];
  const leftOut: string[] = [];
  const missing: string[] = [];
  const once = new Set<string>();
  const seen = new Set<string>();
  let spent = 0;

  function fail(at: string, reason: string): never {
    throw new ToolError('invalid-argument', missing.length
      ? 'Choose these files too, or leave out their #include: ' + missing.slice(0, 20).join(', ') + (missing.length > 20 ? ` and ${missing.length - 20} more` : '') + '.'
      : at + ': ' + reason);
  }
  const spend = (amount: number, at: string) => {
    if ((spent += amount) > maxSpent) fail(at, 'The headers grow too large when they are joined.');
  };
  const expand = (text: string, at: string, within: string[] = []): string =>
    text.replace(/"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\b[a-zA-Z_]\w*/g, word => {
      const macro = macros.get(word);
      if (!macro || within.includes(word)) return word;
      if (macro.call) fail(at, shortened(word) + ' takes arguments. Write out what it stands for.');
      spend(macro.body.length + 1, at);
      return expand(macro.body, at, [...within, word]);
    });
  const isDefined = (name: string, at: string) => {
    if (!own.has(name)) fail(at, 'RzWeb does not know ' + (shortened(name) || 'this condition') + '. Keep only the part that you need.');
    return macros.has(name);
  };
  const holds = (condition: string, at: string) => {
    const [, not, name] = /^(!?)\s*defined\s*(?:\(\s*|\b)(\w+)\s*\)?$/.exec(condition) ?? [];
    if (name) return isDefined(name, at) !== Boolean(not);
    const number = /^\(*\s*(\d+)\s*\)*$/.exec(expand(condition, at))?.[1];
    return number ? Number(number) > 0 : fail(at, 'RzWeb cannot work out #if ' + shortened(condition) + '. Keep only the part that you need.');
  };
  const heading = (name: string) => '/* ' + name.replace(/[*\r\n]/g, '?') + ' */';

  const add = (name: string, depth: number) => {
    if (once.has(name)) return;
    seen.add(name);
    const lines = texts.get(name)!;
    const open: { on: boolean; done: boolean; at: string }[] = [];
    for (let i = 0; i < lines.length; i++) {
      const at = name ? name + ':' + (i + 1) : 'Line ' + (i + 1);
      let line = lines[i];
      let height = 1;
      for (; line.endsWith('\\') && i + 1 < lines.length; height++) line = line.slice(0, -1) + ' ' + lines[++i];
      spend(line.length + 1, at);
      const emit = (text: string) => {
        out.push(text, ...Array<string>(height - 1).fill(''));
        places.push(...Array<string>(height).fill(at));
      };
      const on = open.every(part => part.on);
      const [, word, rest] = /^\s*#\s*(\w*)\s*([^]*)$/.exec(line.trimEnd()) ?? [];
      if (word === undefined) {
        emit(on ? expand(line, at) : '');
      } else if (/^if(?:n?def)?$/.test(word)) {
        const yes = on && (word === 'if' ? holds(rest, at) : isDefined(rest, at) === (word === 'ifdef'));
        open.push({ on: yes, done: yes || !on, at });
        emit('');
      } else if (/^(?:elif|else|endif)$/.test(word)) {
        const part = open[open.length - 1] ?? fail(at, '#' + word + ' has no #if.');
        part.on = !part.done && (word === 'else' || (word === 'elif' && holds(rest, at)));
        part.done ||= part.on;
        if (word === 'endif') open.pop();
        emit('');
      } else if (on && word === 'include') {
        const [, quote, path] = includeOf(line) ?? [];
        const file = path && find(path);
        emit(file && !seen.has(file) ? heading(file) : '');
        if (file && depth === maxDepth) fail(at, 'The headers include each other without an end.');
        if (file) add(file, depth + 1);
        else if (quote === '<') leftOut.push('<' + shortened(path!) + '> (' + at + ')');
        else missing.push(shortened(path ?? rest) + ' (' + at + ')');
      } else {
        if (on && !/^(?:\d*|line)$/.test(word)) {
          if (word === 'define') {
            const [, macro, call, body] = /^([a-zA-Z_]\w*)(\(?)\s*([^]*)$/.exec(rest) ?? fail(at, 'This #define has no name.');
            macros.set(macro, { body, call: Boolean(call) });
          } else if (word === 'undef') macros.delete(rest);
          else if (word === 'pragma' && rest === 'once') once.add(name);
          else fail(at, 'RzWeb cannot apply ' + shortened('#' + word + ' ' + rest) + '. Leave the line out if the declarations do not depend on it.');
        }
        emit('');
      }
    }
    if (open.length) fail(open[open.length - 1].at, 'This condition has no #endif.');
  };
  const start = (name: string) => {
    if (files.length > 1) {
      out.push(heading(name));
      places.push(name + ':1');
    }
    add(name, 0);
  };
  for (const { name } of files) if (!included.has(name)) start(name);
  for (const { name } of files) if (!seen.has(name)) start(name);
  if (missing.length) fail('', '');

  const source = out.join('\n');
  // text without these skips the slow pass.
  const lists = /\b(?:_?alignas\b|__(?:attribute(?:__)?|declspec)\s*\((?:[^;{}]*?\b_*(packed|align(?:ed)?|mode|vector_size|[^\W_]\w*_struct)_*\b|[^;{}]*))/gi;
  const ignored = [...source.matchAll(lists)].find(([list, word]) => word || /alignas$/i.test(list));
  if (ignored) {
    fail(places[source.slice(0, ignored.index).split('\n').length - 1], 'Rizin ignores ' + (ignored[1] ?? ignored[0]) +
      ', so sizes and offsets could be wrong. Leave it out only if they do not depend on it.');
  }
  return { source, places, leftOut };
}

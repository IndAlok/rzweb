import { addressValue, type Address } from './analysisModel';
import type { Token } from './operands';

const keywords = new Set([
  'if', 'else', 'while', 'for', 'return', 'goto', 'break', 'continue', 'switch', 'case', 'default',
  'do', 'sizeof', 'struct', 'union', 'enum', 'typedef', 'const', 'static', 'extern', 'void', 'int',
  'char', 'long', 'short', 'unsigned', 'signed', 'float', 'double', 'bool', 'volatile', 'register',
]);

// a comment, a text, a number, a name, space or a sign.
const part = /(\/\/.*|\/\*.*?(?:\*\/|$))|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.){1,8}')|(0x[\da-f]+|\d+(?:\.\d+)?)(?![\w.])|([a-z_$][\w$]*(?:(?:\.|::)[\w$]+)*)|\s+|./gi;

export interface CodeToken extends Token {
  // the line of a label that a goto names.
  line?: number;
  found?: boolean;
}

// what the words of a decompiled function stand for.
export interface CodeNames {
  // functions as they are named, and as c writes them in front of a bracket.
  words: ReadonlyMap<string, Address>;
  calls: ReadonlyMap<string, Address>;
  labels: ReadonlyMap<string, number>;
  // the addresses that a number can lead to.
  places: ReadonlySet<Address>;
  // a semicolon starts a comment in assembly and ends a statement in c.
  assembly: boolean;
}

const spelled = (name: string) => name.replace(/[^\w$]+/g, '_');
// decompilers leave out what rizin puts in front of a name.
const bare = (name: string) => spelled(name.replace(/^(?:sym|dbg|loc)\.(?:imp\.)?/, ''));

export function functionWords(names: ReadonlyMap<Address, string>) {
  const words = new Map<string, Address>();
  const calls = new Map<string, Address>();
  for (const [at, name] of names) words.set(name, at);
  for (const spell of [spelled, bare]) for (const [at, name] of names) if (!calls.has(spell(name))) calls.set(spell(name), at);
  return { words, calls };
}

export function labelLines(lines: readonly string[]) {
  const labels = new Map<string, number>();
  lines.forEach((line, index) => {
    const label = /^\s*([a-z_]\w*):\s*(?:\/\/.*)?$/i.exec(line)?.[1];
    if (label && !keywords.has(label)) labels.set(label, index);
  });
  return labels;
}

export function codeTokens(text: string, { words, calls, labels, places, assembly }: CodeNames): CodeToken[] {
  const tokens: CodeToken[] = [];
  const numbers = new Set<Address>();
  let plain: Token['hue'];
  const add = (piece: string, hue = plain) => {
    const last = tokens[tokens.length - 1];
    if (last && last.hue === hue && last.to === undefined && last.line === undefined) last.text += piece;
    else if (piece) tokens.push({ text: piece, hue });
  };
  for (const match of text.matchAll(part)) {
    const [piece, comment, string, number, name] = match;
    if (comment) add(piece, 'ink-3');
    else if (string) {
      // instructions that a decompiler leaves as they are: __asm ("jz 0x1150").
      for (const word of string.split(/(0x[\da-f]+)/i)) {
        const at = addressValue(word);
        if (at !== null && places.has(at)) tokens.push({ text: word, hue: 'data', to: at, kind: 'jump' });
        else add(word, 'text');
      }
    } else if (assembly && piece === ';') {
      plain = 'ink-3';
      add(piece);
    } else if (number || name) {
      const holds = /^(?:(?:\w+_)?(0x[\da-f]+)|(?:data|loc|fcn)[._]([\da-f]{4,16}))$/i.exec(piece);
      const at = holds && addressValue(holds[1] ?? '0x' + holds[2]);
      const called = words.get(piece) ?? (/^\s*\(/.test(text.slice(match.index + piece.length)) ? calls.get(piece) : undefined);
      const line = labels.get(piece);
      if (called !== undefined) tokens.push({ text: piece, hue: /(?:^|\.)imp\./.test(piece) ? 'lib' : 'func', to: called, kind: 'call' });
      else if (line !== undefined) tokens.push({ text: piece, hue: 'func', line });
      else if (at !== null && places.has(at)) tokens.push({ text: piece, hue: number ? 'data' : 'func', to: at, kind: 'jump' });
      // a comment starts with the address that the instruction works out, or repeats its number.
      else if (at !== null && (holds![2] || (plain && !numbers.has(at) && /; \[?$/.test(text.slice(Math.max(0, match.index - 3), match.index))))) tokens.push({ text: piece, hue: plain ?? 'data', to: at, kind: 'DATA' });
      else {
        if (at !== null) numbers.add(at);
        add(piece, plain ?? (number ? 'data' : keywords.has(piece) ? 'ink-2' : undefined));
      }
    } else add(piece);
  }
  return tokens;
}

// the names in a line that lead nowhere, each once. comments and texts hold none.
export const wordsOf = (tokens: readonly CodeToken[]) => [...new Set(tokens.flatMap(({ text, hue, to, line }) =>
  to !== undefined || line !== undefined || hue === 'ink-3' || hue === 'text' ? [] : (text.match(/[\w$.]+/g) ?? []).filter(word => /^[a-z_$]/i.test(word))))];

// cuts each part of a line where a match starts and ends. term is written in small letters.
export function foundIn<T extends { text: string }>(tokens: T[], term: string): (T & { found?: boolean })[][] {
  const text = tokens.map(token => token.text).join('').toLowerCase();
  const matches: [number, number][] = [];
  if (term) for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) matches.push([at, at + term.length]);
  if (!matches.length) return tokens.map(token => [token]);
  let start = 0;
  return tokens.map(token => {
    const end = start + token.text.length;
    const edges = [start, ...matches.flat().filter(at => at > start && at < end), end];
    const pieces = edges.slice(1).map((edge, i) => ({
      ...token, text: token.text.slice(edges[i] - start, edge - start), found: matches.some(([from, to]) => edges[i] >= from && edges[i] < to),
    }));
    start = end;
    return pieces;
  });
}

export const markFound = <T extends { text: string }>(tokens: T[], term: string) => foundIn(tokens, term).flat();

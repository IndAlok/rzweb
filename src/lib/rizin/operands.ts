import { formatAddressShort } from '@/lib/utils/format';
import { visibleLine, visibleText } from '@/lib/visibleText';
import type { RzDisasmLine, RzString } from '@/types/rizin';
import { addAddress, addressValue, type Address } from './analysisModel';
import { MOST_LINES, mnemonicOf } from './listingRows';

export type Hue = 'func' | 'lib' | 'text' | 'data' | 'ext' | 'flow' | 'ink-2' | 'ink-3';

export interface Token {
  text: string;
  hue?: Hue;
  // the address behind it, and what leads there: call, jump, fail or the type of the reference.
  to?: Address;
  kind?: string;
  // the name in the file of the function that the instruction leads to.
  original?: true;
}

export interface LineText {
  mnemonic: Token;
  operands: Token[];
  // what the instruction does not say itself: characters, strings and further addresses.
  notes: Token[];
  // addresses that found no room.
  more: number;
}

// what is known about the addresses in a listing.
export interface Known {
  names: ReadonlyMap<Address, string>;
  strings: ReadonlyMap<Address, string>;
  // the names in the file of functions whose names have lost signs.
  originals?: ReadonlyMap<Address, string>;
}

const MOST_NOTES = 4;
const MOST_TEXT = 64;

export function stringsByAddress(strings: readonly RzString[]): Map<Address, string> {
  return new Map(strings.flatMap(({ vaddr, string }) => {
    const at = addressValue(vaddr);
    return at === null ? [] : [[at, string]];
  }));
}

export function quoted(text: string) {
  return `"${visibleText(text.slice(0, MOST_TEXT).replace(/[\\"]/g, '\\$&'))}${text.length > MOST_TEXT ? '…' : ''}"`;
}

const word = /"(?:[^"\\]|\\.)*"?|[$#]?(?:0x[\da-f]+|\d[\da-f]*h|\d+(?:\.\d+)?)(?![\w.])|[$#](?=[a-z]+\.)|[a-z_$@%.?][\w$@.?]*(?:::~?[\w$@.?]+)*|\s+|./gi;
const size = /^(?:byte|[dqtofxyz]?word|[xyz]mmword|ptr|near|far|short|long)$/i;
// v0.16b, z1.s and p0.b are registers with a layout.
const vector = /^[vzp]\d+\.\d*[bhsdq]$/i;

// the names in the file behind the names that a line shows.
export function originalsIn({ jump, refs }: RzDisasmLine, { originals }: Known): string[] {
  if (!originals?.size) return [];
  return [...new Set([jump, ...refs.map(({ addr }) => addr)])].flatMap(at => at === undefined ? [] : originals.get(at) ?? []);
}

function hueOfName(name: string): Hue | undefined {
  if (/(^|\.)imp\./.test(name)) return 'lib';
  if (/^reloc\./.test(name)) return 'ext';
  if (/^str\./.test(name)) return 'text';
  if (/^(?:sym|fcn|loc|method|flirt|case)\.|^(?:entry\d+|main)$/.test(name)) return 'func';
  if (/^(?:obj|data|section|segment|vtable|class|field|unk|switch)\./.test(name)) return 'data';
}

// the address that a number or the end of a name spells out: 0x1139, data.00001bf8.
function written(text: string) {
  const digits = /^[$#]?0x([\da-f]+)$/i.exec(text) ?? /\.(?:0x)?([\da-f]{8,16})$/i.exec(text);
  return digits && addressValue('0x' + digits[1]);
}

interface Target { to: Address; kind: string; named?: boolean }

function tokenise(text: string, targets: Target[], names: Known['names']): Token[] {
  const tokens: Token[] = [];
  const loose: Token[] = [];
  const add = (part: string, hue?: Hue) => {
    const last = tokens[tokens.length - 1];
    if (last && last.hue === hue && last.to === undefined && !loose.includes(last)) last.text += part;
    else tokens.push({ text: part, hue });
  };
  const link = (part: string, target: Target): Token => {
    target.named = true;
    const { to, kind } = target;
    const hue = hueOfName(names.get(to) ?? part) ?? (names.has(to) || kind === 'call' ? 'func' : 'data');
    return { text: part, hue, to, kind };
  };
  const read = (rest: string) => {
    for (const [part] of rest.matchAll(word)) {
      if (part[0] === '"') add(part, 'text');
      else if (/^\s/.test(part)) {
        const last = tokens[tokens.length - 1];
        add(part, last?.hue === 'ink-2' || last?.hue === 'ink-3' ? last.hue : undefined);
      } else if (!/^[$#]?[\da-z_$@%.?]/i.test(part) || /^[$#]$/.test(part)) add(part, 'ink-2');
      else if (size.test(part)) add(part, 'ink-3');
      else {
        const value = written(part);
        const target = value === null ? undefined : targets.find(({ to }) => to === value);
        const hue = vector.test(part) ? undefined : /^[$#]?\d/.test(part) ? 'data' : hueOfName(part);
        if (target) tokens.push(link(part, target));
        else if (hue && (hue !== 'data' || /^[a-z]/i.test(part))) {
          const token = { text: part, hue };
          tokens.push(token);
          loose.push(token);
        } else add(part, hue);
      }
    }
  };

  // the name of a function can hold any characters.
  let rest = text;
  for (const target of targets) {
    const name = visibleText(names.get(target.to) ?? '');
    const at = name ? rest.indexOf(name) : -1;
    if (at < 0 || /[\w.]$/.test(rest.slice(0, at)) || /^[\w.]/.test(rest.slice(at + name.length))) continue;
    read(rest.slice(0, at));
    tokens.push(link(name, target));
    rest = rest.slice(at + name.length);
  }
  read(rest);
  // one name and one address that nothing else stands for belong together. where a jump goes on without its condition is never written.
  const open = targets.filter(({ named, kind }) => !named && kind !== 'fail');
  if (loose.length === 1 && open.length === 1) Object.assign(loose[0], link(loose[0].text, open[0]));
  return tokens;
}

function read(line: RzDisasmLine, { names, strings, originals }: Known): LineText {
  const { offset, type, jump, fail, refs } = line;
  const data = type === 'data';
  const kind = /call/.test(type) ? 'call' : 'jump';
  const targets: Target[] = [];
  const lead = (to: Address | undefined, use: string) => {
    if (to !== undefined && !targets.some(target => target.to === to)) targets.push({ to, kind: use });
  };
  lead(jump, kind);
  if (fail !== addAddress(offset, line.size)) lead(fail, 'fail');
  for (const ref of refs) lead(ref.addr, ref.type);

  // a structure prints a line for every member.
  const lines = line.disasm.split('\n');
  const text = lines.slice(0, MOST_LINES).map(visibleLine).join('\n') + (lines.length > MOST_LINES ? ' …' : '');
  const first = data && !/^\.\w+ .*$/.test(text) ? '' : mnemonicOf(text);
  const rest = text.slice(first.length).trimStart();
  const remark = data ? / ; len=\d+$/.exec(rest)?.[0] ?? '' : '';
  const code = rest.slice(0, rest.length - remark.length);
  // the start of a longer range is a dump, and its words mean nothing.
  const operands = data && code.startsWith('hex length=') ? [{ text: code }] : tokenise(code, targets, names);
  if (remark) operands.push({ text: remark, hue: 'ink-3' });

  const notes: Token[] = [];
  const note = (words: string, hue?: Hue) => notes.push({ text: (notes.length ? '  ' : '') + words, hue });
  const value = type === 'cmp' ? Number(/(?:^|[ ,#$])(0x[\da-f]{2})$/.exec(code)?.[1]) : 0;
  if (value > 0x20 && value < 0x7f) note(`'${String.fromCharCode(value)}'`, 'text');
  const string = refs.map(({ addr }) => strings.get(addr)).find(Boolean);
  if (string) note(quoted(string), 'text');
  originalsIn(line, { names, strings, originals }).forEach((name, i) => {
    if (i || notes.length) note('');
    // a name that runs to the left would turn the signs around.
    notes.push({ text: '“' }, { text: visibleText(name), original: true }, { text: '”' });
  });
  const open = targets.filter(({ named }) => !named);
  open.slice(0, MOST_NOTES).forEach(({ to, kind: use }, i) => {
    const words = use === 'fail' ? 'else ' : use === kind || use === 'CODE' ? 'to ' : '';
    if (i && open[i - 1].kind === use) notes.push({ text: ', ' });
    else if (words || notes.length) note(words);
    notes.push({ text: visibleText(names.get(to) ?? formatAddressShort(to)), to, kind: use });
  });
  return {
    mnemonic: { text: first, hue: data ? 'ink-2' : jump !== undefined || /call|jmp|ret/.test(type) ? 'flow' : undefined },
    operands, notes,
    more: Math.max(0, open.length - MOST_NOTES),
  };
}

// a line is read once, and again only when a name or a string is another one.
const kept = new WeakMap<Known, WeakMap<RzDisasmLine, LineText>>();

export function lineText(line: RzDisasmLine, known: Known): LineText {
  let texts = kept.get(known);
  if (!texts) kept.set(known, texts = new WeakMap());
  let text = texts.get(line);
  if (!text) texts.set(line, text = read(line, known));
  return text;
}

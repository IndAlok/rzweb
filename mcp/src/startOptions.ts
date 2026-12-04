import { baseRefusal, highestBase, readBase } from './loadBase.js';
import { address64 } from './location.js';
import type { RawTarget } from './target.js';
import { ToolError, type ErrorCode } from './toolError.js';

export interface StartOptions {
  // for rzweb_open_with: the letter and then its value.
  engine: string[];
  // aaa for -A, one more a for each further -A.
  depth?: number;
  writable: boolean;
  // -i and -c, in this order.
  scripts: string[];
  commands: string[];
  before: string[];
  silent: boolean;
  // -q: a failing -i script ends the rest.
  quiet: boolean;
  bare: boolean;
  file?: string;
}

const known = '=012AMCwxfF:H:hm:E:e:nk:NdqQs:p:b:B:a:Lui:I:l:R:r:c:D:vVSTzuXt';
const engineLetters = 'abBeEfFIkmMnsuxXz';
const ownOption: Record<string, string> = { 'asm.arch': '-a', 'asm.bits': '-b', 'asm.os': '-k', 'cfg.bigendian': '-E' };

const debugging = 'RzWeb runs no programs, so there is nothing to debug. Open the file and use emulation (ae commands) instead.';
const network = 'RzWeb does not connect to other computers. Open the file here.';
const impossible: Record<string, string> = {
  C: network, '=': network,
  d: debugging, D: debugging, r: debugging, R: debugging,
  l: 'The settings under Report and plugins take plugins of your own, and so does --plugin of the local server. For one session, attach the file and use the L command with its name.',
  H: 'RzWeb has no folders of an installed Rizin to show. Open the file and use the el command for the settings.',
  L: 'This only lists the I/O plugins. Open the file and use the oL command.',
  h: 'This only shows the help. The supported options are listed in the documentation.',
  v: 'This only shows the version. Open the file and use the ver command.',
  V: 'This only shows the versions. Open the file and use the ver command.',
  p: 'Import the project file instead. It brings its own options.',
};

const refuse = (option: string, reason: string, code: ErrorCode = 'invalid-argument') => new ToolError(code, `${option}: ${reason}`);

// shell word splitting without expansion. on windows a backslash is part of a path, unless before a quote.
export function wordsOf(line: string, windows = false) {
  const words: string[] = [];
  let word: string | undefined;
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\\' && quote === '"' && (windows ? '"' : '"\\$`').includes(line[i + 1] || ' ')) word += line[++i];
      else word += c;
    } else if (/\s/.test(c)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else {
      word ??= '';
      if (c === '"' || c === "'") quote = c;
      else if (c === '\\' && (!windows || /["']/.test(line[i + 1] ?? ''))) {
        if (++i === line.length) throw new ToolError('invalid-argument', 'The options end with a backslash.');
        word += line[i];
      } else word += c;
    }
  }
  if (quote) throw new ToolError('invalid-argument', `A ${quote} in the options is not closed.`);
  if (word !== undefined) words.push(word);
  return words;
}

const quoted = (word: string) => /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`;

export function readStartOptions(line: string, windows = false): StartOptions {
  const words = wordsOf(line, windows);
  if (words[0] === 'rizin') words.shift();
  const options: StartOptions = { engine: [], writable: false, scripts: [], commands: [], before: [], silent: false, quiet: false, bare: false };
  let analyses = 0;
  let at = 0;
  for (; at < words.length; at++) {
    const word = words[at];
    if (word === '--') {
      at++;
      break;
    }
    if (word.startsWith('--')) {
      if (word === '--cmd-catalog') throw refuse(word, 'This only prints the commands. Open the file and use the help of the console.', 'unsupported');
      throw refuse(word, 'Rizin has no such option.');
    }
    if (word === '-') {
      throw refuse('-', 'This reads the file from the input of a terminal, and there is none here. Leave it out and choose the file.', 'unsupported');
    }
    if (!word.startsWith('-')) break;
    for (let i = 1; i < word.length; i++) {
      const letter = word[i];
      const option = '-' + letter;
      const place = letter === ':' ? -1 : known.indexOf(letter);
      if (place < 0 || 'QSt'.includes(letter)) throw refuse(option, 'Rizin has no such option.');
      const reason = impossible[letter];
      if (reason) throw refuse(option, reason, 'unsupported');
      let value = '';
      if (known[place + 1] === ':') {
        const own = i + 1 < word.length;
        if (!own && at + 1 >= words.length) throw refuse(option, 'A value is missing.');
        value = own ? word.slice(i + 1) : words[++at];
        i = word.length;
        checkValue(option, value);
      }
      if (letter === 'A') analyses++;
      else if (letter === 'w') options.writable = true;
      else if (letter === 'i') options.scripts.push(value);
      else if (letter === 'c') options.commands.push(value);
      else if (letter === '2') options.silent = true;
      else if (letter === 'q') options.quiet = true;
      else if (letter === 'N') options.bare = true;
      else if (engineLetters.includes(letter)) options.engine.push(letter + value);
      if (letter === 'I') options.before.push(value);
    }
  }
  if (analyses) options.depth = Math.min(3, analyses + 1);
  const files = words.slice(at);
  if (files.length > 1) throw new ToolError('invalid-argument', `Only one file opens at a time. Open ${files[1]} by itself, and write the options before the file name.`);
  if (files[0] === '=') throw refuse('=', 'This opens 512 empty bytes. Choose a file with zeroes instead.', 'unsupported');
  if (files[0]) options.file = files[0];
  return options;
}

export function readBesideFile(line: string, windows = false) {
  const options = readStartOptions(line, windows);
  if (options.file) throw new ToolError('invalid-argument', `Leave ${options.file} out of the options. The file is chosen already.`);
  return options;
}

export function commandOption({ before, scripts, commands, engine }: StartOptions) {
  const setting = engine.map(line => /^e(cmd\.(?!(?:depth|hitinfo|repeat)=)[^=]*)/.exec(line)?.[1]).find(Boolean);
  return before.length ? '-I' : scripts.length ? '-i' : commands.length ? '-c' : setting && '-e ' + setting;
}

export interface StartRun {
  scripts: { name: string; text: string }[];
  commands: string[];
  silent: boolean;
  quiet: boolean;
}

function checkValue(option: string, value: string) {
  if (!value.trim()) throw refuse(option, 'A value is missing.');
  if (/[\r\n]/.test(value) && option !== '-c') throw refuse(option, 'The value has to stand in one line.');
  if (option === '-E' && value !== 'big' && value !== 'little') throw refuse(option, `Write big or little, not ${value}.`);
  if (option === '-b' && !/^[1-9]\d*$/.test(value)) throw refuse(option, `${value} is no number of bits.`);
  if (option === '-e') {
    if (value === 'q') throw refuse(option, 'This only lists the settings. Open the file and use the elq command.', 'unsupported');
    const own = Object.keys(ownOption).find(name => value.startsWith(name));
    if (own) throw refuse(option, `Use ${ownOption[own]} for ${own}.`);
    if (!/^[^=\s]+=/.test(value)) throw refuse(option, `Write ${value} as name=value.`);
  }
}

export interface StartForm {
  target?: RawTarget;
  loadBase?: string;
  depth?: number;
  writable?: boolean;
  options?: string;
}

const lineOf = (engine: string[], { before = [], scripts = [], commands = [], silent, quiet, bare }: Partial<StartOptions> = {}) => [
  ...engine.filter(line => line[0] !== 'I').flatMap(([letter, ...value]) => value.length ? ['-' + letter, quoted(value.join(''))] : ['-' + letter]),
  ...before.flatMap(file => ['-I', quoted(file)]), ...scripts.flatMap(file => ['-i', quoted(file)]), ...commands.flatMap(command => ['-c', quoted(command)]),
  ...silent ? ['-2'] : [], ...quiet ? ['-q'] : [], ...bare ? ['-N'] : [],
].join(' ');

export function formOf(options: StartOptions): StartForm {
  const last = (letter: string) => options.engine.filter(line => line[0] === letter).pop()?.slice(1);
  const [arch, bits, map = '0', base] = [last('a'), last('b'), last('m'), last('B')];
  const at = address64(map);
  let rest = options.engine;
  let target: RawTarget | undefined;
  let loadBase: string | undefined;
  if (rest.filter(line => line === 'n').length === 1 && arch && bits && Number(bits) <= 64 && at) {
    target = { arch, bits: Number(bits), bigEndian: last('E') === 'big', base: at };
    // -m is also a seek, and the last one counts. the base has no effect on raw bytes.
    const mapped = rest.map(line => line[0]).lastIndexOf('m');
    rest = rest.filter((line, i) => !'nabEmB'.includes(line[0]) && !(line[0] === 's' && i < mapped));
  } else if (base && address64(base) && !rest.some(line => 'nm'.includes(line[0]))) {
    loadBase = address64(base)!;
    rest = rest.filter(line => line[0] !== 'B');
  }
  return { target, loadBase, depth: options.depth, writable: options.writable || undefined, options: lineOf(rest, options) || undefined };
}

export function lineOfForm({ target, loadBase, depth, writable, options = '' }: StartForm) {
  const own = [
    ...target ? ['n', 'a' + target.arch, 'b' + target.bits, 'E' + (target.bigEndian ? 'big' : 'little'), 'm' + address64(target.base)] : [],
    ...loadBase ? ['B' + loadBase] : [],
  ];
  return [writable && '-w', depth && depth > 1 && '-' + 'A'.repeat(depth - 1), lineOf(own), options].filter(Boolean).join(' ');
}

export function engineOptions({ target, loadBase, options = '' }: Pick<StartForm, 'target' | 'loadBase' | 'options'>) {
  return [...readStartOptions(lineOfForm({ target, loadBase })).engine, ...readStartOptions(options).engine];
}

// without the -I scripts: a project for rizin already has their settings.
export const optionsInRizin = ({ line }: Pick<OpenedWith, 'line'>) => lineOf(readStartOptions(line).engine) || undefined;

export function requireBeside(options: StartOptions, field: string) {
  const own = options.engine.find(line => 'nabEmBF'.includes(line[0]));
  if (own) throw refuse('-' + own[0], `Leave it out, ${field} says it already.`);
}

export const keptOptions = (options: StartOptions, form = formOf(options)) =>
  lineOf(readStartOptions(form.options ?? '').engine, { before: options.before });

export interface OpenedWith {
  line: string;
  before?: { name: string; text: string }[];
}

const mostText = 256 * 1024;

export function checkOpenedWith(value: unknown): OpenedWith | undefined {
  if (value === undefined) return undefined;
  const { line, before = [] } = (value ?? {}) as Partial<OpenedWith>;
  if (typeof line !== 'string' || !Array.isArray(before) || before.some(script => typeof script?.name !== 'string' || typeof script.text !== 'string')) {
    throw new Error('Invalid start options of a project.');
  }
  if (line.length + before.reduce((size, { text }) => size + text.length, 0) > mostText) throw new Error('The start options of a project are too long.');
  const wanted = readStartOptions(line).before;
  const missing = wanted.find(name => !before.some(script => script.name === name));
  if (missing !== undefined) throw refuse('-I', `The script ${missing} is missing.`);
  return { line, before: before.length ? before.map(({ name, text }) => ({ name, text })) : undefined };
}

const systems = (run: (command: string) => string) => run('e asm.os=?').split(/\s+/).filter(Boolean);
const listed: Record<string, string> = { a: 'La', F: 'iL' };
const withList = (failed: string) => {
  const command = /of this name\.?$/.test(failed) && listed[/^-(\w)/.exec(failed)?.[1] ?? ''];
  return command ? `${failed.replace(/\.$/, '')}. Open the file without -${failed[1]} and use the ${command} command, which lists them.` : failed;
};

interface Files {
  writeFile(path: string, data: string): void;
  unlink(path: string): void;
}

// a base of its own is measured first, as without options.
export function openStarted(
  { files, open, run, refusal }: { files: Files; open: (options: string) => string | undefined; run: (command: string) => string; refusal: () => ToolError | undefined },
  { target, loadBase, options }: { target?: RawTarget; loadBase?: string; options: OpenedWith },
) {
  const staged = (options.before ?? []).map(({ name, text }, i) => ({ name, text, path: `/tmp/before-${i}.rz` }));
  const start = (at?: string) => {
    const lines = engineOptions({ target, options: options.line })
      .map(line => line[0] === 'I' ? 'I' + staged.find(({ name }) => name === line.slice(1))!.path : line);
    const failed = open([...lines, ...at ? ['B' + at] : []].join('\n'));
    if (failed) throw refusal() ?? new ToolError('open-failed', withList(staged.reduce((text, { path, name }) => text.split(path).join(name), failed)));
    const system = lines.filter(line => line[0] === 'k').pop()?.slice(1);
    if (system !== undefined && !systems(run).includes(system)) throw new ToolError('open-failed', `-k ${system}: Rizin has no system of this name. It knows ${systems(run).sort().join(', ')}.`);
  };
  for (const { path, text } of staged) files.writeFile(path, text);
  try {
    start();
    const ownBase = target ? undefined : readBase(run);
    if (!loadBase || !ownBase || loadBase === ownBase) return { ownBase };
    const highest = highestBase(run, ownBase);
    start(loadBase);
    if (readBase(run) !== loadBase) throw baseRefusal(loadBase, highest);
    return { ownBase, loadBase, highestBase: highest };
  } finally {
    for (const { path } of staged) files.unlink(path);
  }
}

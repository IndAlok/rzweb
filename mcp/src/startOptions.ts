import { address64 } from './location.js';
import type { RawTarget } from './target.js';
import { ToolError, type ErrorCode } from './toolError.js';
// a line as typed after rizin, read like its own getopt does.

export interface StartOptions {
  // for rzweb_open_with: the letter and then its value.
  engine: string[];
  // aaa for -A, one more for each further A.
  depth?: number;
  writable: boolean;
  // -i and -c, in this order.
  scripts: string[];
  commands: string[];
  // -I
  before: string[];
  // -2
  silent: boolean;
  // -q: a script of -i that fails ends the rest.
  quiet: boolean;
  // -N: without the start script.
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
  l: 'The settings under Runtime take plugins of your own, and so does --plugin of the local server. For one session, attach the file and use the L command with its name.',
  H: 'RzWeb has no folders of an installed Rizin to show. The settings are listed by the e command.',
  L: 'This only lists the I/O plugins. Open the file and use the oL command.',
  h: 'This only shows the help. The supported options are listed in the documentation.',
  v: 'This only shows the version. Open the file and use the ?V command.',
  V: 'This only shows the versions. Open the file and use the ?V command.',
  p: 'Import the project file instead. It brings its own options.',
};

const refuse = (option: string, reason: string, code: ErrorCode = 'invalid-argument') => new ToolError(code, `${option}: ${reason}`);

// words as a shell separates them. nothing is expanded.
export function wordsOf(line: string) {
  const words: string[] = [];
  let word: string | undefined;
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = '';
      else if (c === '\\' && quote === '"' && '"\\$`'.includes(line[i + 1] || ' ')) word += line[++i];
      else word += c;
    } else if (/\s/.test(c)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else {
      word ??= '';
      if (c === '"' || c === "'") quote = c;
      else if (c === '\\') {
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

export function readStartOptions(line: string): StartOptions {
  const words = wordsOf(line);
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
      if (words[at + 1]?.startsWith('-')) throw refuse('-', 'Write it behind the options.');
      break;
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
  if (files[0] && files[0] !== '-') options.file = files[0];
  return options;
}

// for a file that is chosen already.
export function readBesideFile(line: string) {
  const options = readStartOptions(line);
  if (options.file) throw new ToolError('invalid-argument', `Leave ${options.file} out of the options. The file is chosen already.`);
  return options;
}

// the option of a line that runs commands, if there is one.
export function commandOption({ before, scripts, commands, engine }: StartOptions) {
  const setting = engine.map(line => /^e(cmd\.(?!(?:depth|hitinfo|repeat)=)[^=]*)/.exec(line)?.[1]).find(Boolean);
  return before.length ? '-I' : scripts.length ? '-i' : commands.length ? '-c' : setting && '-e ' + setting;
}

// what runs after a file was opened and analyzed.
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
    if (value === 'q') throw refuse(option, 'This only lists the settings. Open the file and use the eq command.', 'unsupported');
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
  // what the other fields cannot say.
  options?: string;
}

const lineOf = (engine: string[], { before = [], scripts = [], commands = [], silent, quiet, bare }: Partial<StartOptions> = {}) => [
  ...engine.filter(line => line[0] !== 'I').flatMap(([letter, ...value]) => value.length ? ['-' + letter, quoted(value.join(''))] : ['-' + letter]),
  ...before.flatMap(file => ['-I', quoted(file)]), ...scripts.flatMap(file => ['-i', quoted(file)]), ...commands.flatMap(command => ['-c', quoted(command)]),
  ...silent ? ['-2'] : [], ...quiet ? ['-q'] : [], ...bare ? ['-N'] : [],
].join(' ');

// a processor for raw bytes, a base, the depth and the write access have fields of their own.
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

// the way back. regions, a cpu and an entry have no option.
export function lineOfForm({ target, loadBase, depth, writable, options = '' }: StartForm) {
  const own = [
    ...target ? ['n', 'a' + target.arch, 'b' + target.bits, 'E' + (target.bigEndian ? 'big' : 'little'), 'm' + address64(target.base)] : [],
    ...loadBase ? ['B' + loadBase] : [],
  ];
  return [writable && '-w', depth && depth > 1 && '-' + 'A'.repeat(depth - 1), lineOf(own), options].filter(Boolean).join(' ');
}

// what rzweb_open_with gets for a project.
export function engineOptions({ target, loadBase, options = '' }: Pick<StartForm, 'target' | 'loadBase' | 'options'>) {
  return [...readStartOptions(lineOfForm({ target, loadBase })).engine, ...readStartOptions(options).engine];
}

// without the -I scripts. a project for rizin already has what they did to its settings.
export const optionsInRizin = ({ line }: Pick<OpenedWith, 'line'>) => lineOf(readStartOptions(line).engine) || undefined;

// a target names these itself.
export function requireBeside(options: StartOptions, field: string) {
  const own = options.engine.find(line => 'nabEmBF'.includes(line[0]));
  if (own) throw refuse('-' + own[0], `Leave it out, ${field} says it already.`);
}

// what a project keeps of a line beside the fields: everything that counts for each opening.
export const keptOptions = (options: StartOptions, form = formOf(options)) =>
  lineOf(readStartOptions(form.options ?? '').engine, { before: options.before });

// what a project keeps, so that it opens the same way again. before has the texts of the -I scripts.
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

interface Files {
  writeFile(path: string, data: string): void;
  unlink(path: string): void;
}

// opens a program with the options of its project. a base of its own is measured first, as without options.
export function openStarted(
  { files, open, base }: { files: Files; open: (options: string) => string | undefined; base: () => string | undefined },
  { target, loadBase, options }: { target?: RawTarget; loadBase?: string; options: OpenedWith },
) {
  const staged = (options.before ?? []).map(({ name, text }, i) => ({ name, text, path: `/tmp/before-${i}.rz` }));
  const start = (at?: string) => {
    const lines = engineOptions({ target, options: options.line })
      .map(line => line[0] === 'I' ? 'I' + staged.find(({ name }) => name === line.slice(1))!.path : line);
    const failed = open([...lines, ...at ? ['B' + at] : []].join('\n'));
    if (failed) throw new ToolError('open-failed', staged.reduce((text, { path, name }) => text.split(path).join(name), failed));
  };
  for (const { path, text } of staged) files.writeFile(path, text);
  try {
    start();
    const ownBase = target ? undefined : base();
    if (!loadBase || !ownBase || loadBase === ownBase) return { ownBase };
    start(loadBase);
    if (base() !== loadBase) throw new ToolError('open-failed', `This file cannot be loaded at base ${loadBase}.`);
    return { ownBase, loadBase };
  } finally {
    for (const { path } of staged) files.unlink(path);
  }
}

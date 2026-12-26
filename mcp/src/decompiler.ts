import { address64 } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { ToolError } from './toolError.js';

export const pluginCommands = ['pdg', 'pdd', 'pdc'] as const;
type PluginCommand = (typeof pluginCommands)[number];
export type DecompilerChoice = PluginCommand | 'pseudo' | 'auto';
export const decompilerNames: Record<DecompilerChoice, string> = {
  auto: 'Automatic', pdg: 'Ghidra', pdd: 'jsdec', pdc: 'pdc', pseudo: 'Pseudo-disassembly',
};

export interface FunctionListing {
  code: string;
  engine: Exclude<DecompilerChoice, 'auto'>;
  // false for plain disassembly as well.
  pseudo: boolean;
  // the source line index refers to the same index in code.split('\n').
  addresses: (string | null)[];
  notice?: string;
}

// what `libdec/archs.js` of jsdec names. it refuses every other processor.
const jsdecProcessors = ['6502', '8051', 'arm', 'avr', 'dalvik', 'm68k', 'mips', 'ppc', 'riscv', 'sh', 'sparc', 'v850', 'wasm', 'x86'];
export const reads = (engine: string, arch: string | null) => engine !== 'pdd' || !!arch && jsdecProcessors.includes(arch);

export function listingEngines(commands: Record<string, unknown>) {
  return pluginCommands.filter((name) => Object.prototype.hasOwnProperty.call(commands, name));
}

// jsdec can put escaped ansi sequences into json strings. styling goes after the decoding, so escaped source text stays.
const styling = new RegExp(String.fromCharCode(27) + '\\[[0-9;?]*[ -/]*[@-~]', 'g');

const settings = {
  'asm.pseudo': true,
  'asm.offset': true,
  'asm.bytes': false,
  'asm.lines': false,
  'asm.xrefs': false,
  'asm.sub.names': true,
  'asm.sub.var': true,
};

type Run = (command: string) => string;

// jsdec names an architecture that it does not know and calls everything else a crash.
function jsdecReason(errors: unknown) {
  if (!Array.isArray(errors)) return 'jsdec did not return line records.';
  const [first] = String(errors[0]).split('\n');
  return / is not currently supported\.$/.test(first) ? 'jsdec: ' + first : 'jsdec could not decompile this function.';
}

export function parseJsdec(text: string): FunctionListing {
  const value = parseNativeJson(text);
  if (!Array.isArray(value?.lines)) throw new Error(jsdecReason(value?.errors));
  const lines: string[] = [];
  const addresses: (string | null)[] = [];
  for (const line of value.lines) {
    if (typeof line?.str !== 'string') throw new Error('Invalid jsdec line.');
    const address = line.offset == null ? null : address64(line.offset);
    if (line.offset != null && !address) throw new Error('Invalid jsdec line address.');
    for (const part of line.str.split(/\r?\n/)) {
      lines.push(part.replace(styling, ''));
      addresses.push(address === '0xffffffffffffffff' ? null : address);
    }
  }
  const code = lines.join('\n');
  if (!code.trim()) throw new Error('jsdec returned an empty listing.');
  return { code, addresses, pseudo: false, engine: 'pdd' };
}

// ghidra counts its marks in bytes of the whole text. like in `pdgo`, the first one that touches a line gives its address.
export function parseGhidra(text: string): FunctionListing {
  const value = parseNativeJson(text);
  if (typeof value?.code !== 'string' || !Array.isArray(value.annotations)) {
    const [reason] = Array.isArray(value?.errors) ? value.errors : [];
    throw new Error(reason ? 'Ghidra: ' + String(reason).replace(/^Ghidra Decompiler Error: /, '') : 'Ghidra did not return a listing.');
  }
  const code = value.code.trimEnd();
  if (!code) throw new Error('Ghidra returned an empty listing.');
  const lines: string[] = code.split('\n');
  const bytes = new TextEncoder();
  let end = 0;
  const ends = lines.map(line => end += bytes.encode(line).length + 1);
  const addresses: (string | null)[] = lines.map(() => null);
  for (const mark of value.annotations) {
    if (mark?.type !== 'offset') continue;
    const address = address64(mark.offset);
    if (!address) throw new Error('Invalid Ghidra line address.');
    let line = 0;
    for (let high = lines.length; line < high;) {
      const middle = (line + high) >> 1;
      if (ends[middle] > mark.start) high = middle;
      else line = middle + 1;
    }
    for (; line < lines.length && (line ? ends[line - 1] : 0) < mark.end; line++) addresses[line] ??= address;
  }
  return { code, addresses, pseudo: false, engine: 'pdg' };
}

function pseudoListing(run: Run, target: string): FunctionListing {
  const restore: string[] = [];
  const set = (name: string, requested: boolean) => {
    const current = run('e ' + name).trim();
    if (current !== 'true' && current !== 'false') throw new Error('Cannot read ' + name + '.');
    if (current === String(requested)) return;
    restore.push('e ' + name + '=' + current);
    run('e ' + name + '=' + requested);
  };
  const read = () => {
    const text = run('pdf @ ' + target).trimEnd();
    const addresses: (string | null)[] = [];
    const lines = text ? text.split(/\r?\n/).map((line) => {
      // only addresses that rizin printed become links. a signature or a comment is no instruction.
      const match = /^\s*(0x[0-9a-f]{1,16})(?:[ \t]{2,}|$)/i.exec(line);
      addresses.push(match ? address64(match[1]) : null);
      return match ? line.slice(match[0].length) : line;
    }) : [];
    return { lines, addresses };
  };
  try {
    for (const [name, requested] of Object.entries(settings)) set(name, requested);
    const { lines, addresses } = read();
    // a row inside of another instruction starts with a tilde.
    const instructions = lines.filter((_, i) => addresses[i]).map(line => line.replace(/^~\s*/, ''))
      // the same data stands in every listing.
      .filter(line => !/^\.\w/.test(line));
    if (!instructions.length || instructions.some(line => line && !line.startsWith(';'))) {
      return { code: lines.join('\n'), pseudo: true, engine: 'pseudo', addresses };
    }
    set('asm.pseudo', false);
    const plain = read();
    return {
      code: plain.lines.join('\n'), pseudo: false, engine: 'pseudo', addresses: plain.addresses,
      notice: 'Rizin has no pseudo syntax for these instructions. Showing plain disassembly.',
    };
  } finally {
    // goes on when one setting is not there any more.
    const failed: string[] = [];
    for (const command of restore.reverse()) {
      try { run(command); } catch { failed.push(command.slice(2).split('=')[0]); }
    }
    // eslint-disable-next-line no-unsafe-finally -- a setting that stays changed matters more than the first error.
    if (failed.length) throw new Error('Could not restore Rizin settings ' + failed.join(', '));
  }
}

function decompile(run: Run, commands: Record<string, unknown>, engine: PluginCommand, target: string): FunctionListing {
  if (engine === 'pdd' && Object.prototype.hasOwnProperty.call(commands, 'pddj')) return parseJsdec(run('pddj @ ' + target));
  if (engine === 'pdg' && Object.prototype.hasOwnProperty.call(commands, 'pdgj')) {
    const text = run('pdgj @ ' + target);
    if (text.trim()) return parseGhidra(text);
    throw new Error('No output from Ghidra.');
  }
  const code = run(engine + ' @ ' + target).trimEnd();
  if (!code.trim()) throw new Error('No output from ' + decompilerNames[engine] + '.');
  return { code, engine, pseudo: false, addresses: code.split('\n').map(() => null) };
}

function hasFunction(run: Run, target: string) {
  try { return parseNativeJson(run('afij @ ' + target))?.length !== 0; } catch { return true; }
}

export function functionListing(
  run: Run, commands: Record<string, unknown>, address: unknown, choice: DecompilerChoice = 'auto',
): FunctionListing {
  const target = address64(address);
  if (!target || target === '0xffffffffffffffff') throw new Error('An exact function address is required.');
  const available = listingEngines(commands);
  if (choice !== 'auto' && choice !== 'pseudo' && !available.includes(choice)) {
    throw new Error('The requested decompiler is unavailable in this runtime.');
  }
  const engines = choice === 'auto' ? available : [choice];
  const pseudo = (reason: string) => {
    const listing = pseudoListing(run, target);
    return { ...listing, notice: reason + ' ' + (listing.notice ?? 'Showing Rizin pseudo-disassembly.') };
  };
  try {
    if (choice === 'pseudo') return pseudoListing(run, target);
    if (!engines.length) return pseudo('This engine was built without decompilers.');
    // the next one takes what the one before it cannot read, and the listing says why.
    const reasons: string[] = [];
    for (const engine of engines) {
      try {
        const listing = decompile(run, commands, engine as PluginCommand, target);
        return reasons.length ? { ...listing, notice: reasons.join(' ') + ' Showing ' + decompilerNames[listing.engine] + '.' } : listing;
      } catch (error) {
        if (choice !== 'auto') throw error;
        reasons.push(error instanceof Error ? error.message : String(error));
      }
    }
    return pseudo(reasons.join(' '));
  } catch (error) {
    if (hasFunction(run, target)) throw error;
    throw new ToolError('not-found', 'No analyzed function at ' + target + '. Select a function, or analyze the file first.');
  }
}

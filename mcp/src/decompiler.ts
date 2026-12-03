import { address64 } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { codeOf, noMemory, NoFunction, shortOfMemory } from './toolError.js';

export const pluginCommands = ['pdg', 'pdd', 'pdz'] as const;
type PluginCommand = (typeof pluginCommands)[number];
export type DecompilerChoice = PluginCommand | 'pseudo' | 'auto';
export const decompilerNames: Record<DecompilerChoice, string> = {
  auto: 'Automatic', pdg: 'Ghidra', pdd: 'jsdec', pdz: 'RetDec', pseudo: 'Pseudo-disassembly',
};

export interface FunctionListing {
  code: string;
  engine: Exclude<DecompilerChoice, 'auto'>;
  pseudo: boolean;
  // the source line index refers to the same index in code.split('\n').
  addresses: (string | null)[];
  notice?: string;
}

const jsdecProcessors = ['6502', '8051', 'arm', 'avr', 'dalvik', 'm68k', 'mips', 'ppc', 'riscv', 'sh', 'sparc', 'v850', 'wasm', 'x86'];
const ghidraProcessors = ['6502', '8051', 'arm', 'avr', 'bpf', 'cbpf', 'cr16', 'dalvik', 'ghidra', 'hexagon', 'hppa', 'i8080', 'java', 'loongarch', 'm680x', 'm68k', 'mcs96',
  'mips', 'msp430', 'pic', 'ppc', 'riscv', 'sh', 'sparc', 'tricore', 'v850', 'x86', 'xtensa', 'z80'];
const retdecProcessors = ['arm', 'mips', 'ppc', 'x86'];
const processors: Record<string, string[]> = { pdd: jsdecProcessors, pdg: ghidraProcessors, pdz: retdecProcessors };
export const reads = (engine: string, arch: string | null) => !processors[engine] || !!arch && processors[engine].includes(arch);

export function listingEngines(commands: Record<string, unknown>) {
  return pluginCommands.filter((name) => Object.prototype.hasOwnProperty.call(commands, name));
}

// jsdec can escape ansi sequences in json strings, so strip after decoding. escaped source text stays.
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

// jsdec writes the engine's internal path before the code, replaced by name.
export function parseJsdec(text: string, name = ''): FunctionListing {
  const value = parseNativeJson(text);
  if (!Array.isArray(value?.lines)) throw new Error(jsdecReason(value?.errors));
  const lines: string[] = [];
  const addresses: (string | null)[] = [];
  for (const line of value.lines) {
    if (typeof line?.str !== 'string') throw new Error('Invalid jsdec line.');
    const address = line.offset == null ? null : address64(line.offset);
    if (line.offset != null && !address) throw new Error('Invalid jsdec line address.');
    for (const part of line.str.split(/\r?\n/)) {
      lines.push(part.replace(styling, '').replace(/^\/\* \/work\/\S+ @ (?=0x[0-9a-f]+ \*\/$)/, () => '/* ' + (name && name.replace(/\s+/g, ' ').replace(/\*\//g, '* /') + ' @ ')));
      addresses.push(address === '0xffffffffffffffff' ? null : address);
    }
  }
  const code = lines.join('\n');
  if (!code.trim()) throw new Error('jsdec returned an empty listing.');
  return { code, addresses, pseudo: false, engine: 'pdd' };
}

function retdecReason(message: string) {
  const reason = message.slice('retdec: '.length).replace(/\s+/g, ' ').trim();
  if (shortOfMemory.test(reason)) return 'RetDec broke off. ' + noMemory;
  return 'RetDec: ' + reason + (reason.endsWith('.') ? '' : '.');
}

function ghidraReason(error: unknown) {
  const reason = String(error).replace(/^Ghidra Decompiler Error: /, '').replace(/\s+/g, ' ').trim();
  const [, unknown] = /^Could not match asm\.arch (\S+)/.exec(reason) ?? [];
  if (unknown) return 'Ghidra does not read ' + unknown + '.';
  return 'Ghidra: ' + reason + (reason.endsWith('.') ? '' : '.');
}

// ghidra and retdec count marks in bytes of the whole text. as in `pdgo`, the first mark touching a line
// gives its address, and an empty line goes with the next one.
export function parseMarked(text: string, engine: 'pdg' | 'pdz' = 'pdg'): FunctionListing {
  const name = decompilerNames[engine];
  const value = parseNativeJson(text);
  if (typeof value?.code !== 'string' || !Array.isArray(value.annotations)) {
    throw new Error(Array.isArray(value?.errors) ? ghidraReason(value.errors[0]) : name + ' did not return a listing.');
  }
  const code = value.code.trimEnd();
  if (!code) throw new Error(name + ' returned an empty listing.');
  const lines: string[] = code.split('\n');
  const bytes = new TextEncoder();
  let end = 0;
  const ends = lines.map(line => end += bytes.encode(line).length + 1);
  const addresses: (string | null)[] = lines.map(() => null);
  for (const mark of value.annotations) {
    if (mark?.type !== 'offset') continue;
    const address = address64(mark.offset);
    if (!address) throw new Error('Invalid ' + name + ' line address.');
    let line = 0;
    for (let high = lines.length; line < high;) {
      const middle = (line + high) >> 1;
      if (ends[middle] >= mark.start) high = middle;
      else line = middle + 1;
    }
    for (; line < lines.length && (line ? ends[line - 1] : 0) < mark.end; line++) addresses[line] ??= address;
  }
  return { code, addresses, pseudo: false, engine };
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
    const failed: string[] = [];
    for (const command of restore.reverse()) {
      try { run(command); } catch { failed.push(command.slice(2).split('=')[0]); }
    }
    // eslint-disable-next-line no-unsafe-finally -- a setting that stays changed matters more than the first error.
    if (failed.length) throw new Error('Could not restore Rizin settings ' + failed.join(', '));
  }
}

function decompile(run: Run, commands: Record<string, unknown>, engine: PluginCommand, target: string, name?: string): FunctionListing {
  const json = Object.prototype.hasOwnProperty.call(commands, engine + 'j');
  let text: string;
  try {
    text = run(`${engine}${json ? 'j' : ''} @ ${target}`).trimEnd();
  } catch (error) {
    const { message } = error as Error;
    if (/^\w+ cannot be used: /.test(message)) throw new Error(decompilerNames[engine] + ' could not be loaded.');
    if (message.startsWith('Ghidra Decompiler Error: ')) throw new Error(ghidraReason(message));
    if (message.startsWith('retdec: ')) throw new Error(retdecReason(message));
    throw error;
  }
  if (!text.trim()) throw new Error('No output from ' + decompilerNames[engine] + '.');
  if (json) return engine === 'pdd' ? parseJsdec(text, name) : parseMarked(text, engine);
  return { code: text, engine, pseudo: false, addresses: text.split('\n').map(() => null) };
}

export function decompilerOf(command = '') {
  const [, engine, address] = /^\s*(pd[gdz])\w*(?:\s*@\s*(0x[0-9a-f]+))?(?:\s*@e:\S+)?\s*$/i.exec(command) ?? [];
  return engine ? { engine: engine as PluginCommand, address: address64(address) } : undefined;
}

function hasFunction(run: Run, target: string) {
  try { return parseNativeJson(run('afij @ ' + target))?.length !== 0; } catch { return true; }
}

export function functionListing(
  run: Run, commands: Record<string, unknown>, address: unknown, choice: DecompilerChoice = 'auto', name?: string,
): FunctionListing {
  const target = address64(address);
  if (!target || target === '0xffffffffffffffff') throw new Error('An exact function address is required.');
  const available = listingEngines(commands);
  if (choice !== 'auto' && choice !== 'pseudo' && !available.includes(choice)) {
    throw new Error('The requested decompiler is unavailable in this runtime.');
  }
  // retdec reads nothing the others do not, and is large and slow, so only on request.
  const usual = available.filter(engine => engine !== 'pdz');
  const arch = choice === 'auto' && usual.length ? run('e asm.arch').trim() : '';
  const strange = arch ? usual.filter(engine => !reads(engine, arch)) : [];
  const engines = choice === 'auto' ? usual.filter(engine => !strange.includes(engine)) : [choice];
  const pseudo = (reason: string) => {
    const listing = pseudoListing(run, target);
    return { ...listing, notice: reason + ' ' + (listing.notice ?? 'Showing Rizin pseudo-disassembly.') };
  };
  try {
    if (choice === 'pseudo') return pseudoListing(run, target);
    if (!usual.length) return pseudo('This engine was built without decompilers.');
    const reasons = strange.length ? [`${strange.map(engine => decompilerNames[engine]).join(' and ')} ${strange.length > 1 ? 'do' : 'does'} not read ${arch}.`] : [];
    for (const engine of engines) {
      try {
        const listing = decompile(run, commands, engine as PluginCommand, target, name);
        return reasons.length ? { ...listing, notice: reasons.join(' ') + ' Showing ' + decompilerNames[listing.engine] + '.' } : listing;
      } catch (error) {
        // a stop ends the whole listing, not just one decompiler.
        if (choice !== 'auto' || codeOf(error) === 'cancelled') throw error;
        reasons.push(error instanceof Error ? error.message : String(error));
      }
    }
    return pseudo(reasons.join(' '));
  } catch (error) {
    if (hasFunction(run, target)) throw error;
    throw new NoFunction('No analyzed function at ' + target + '. Select a function, or analyze the file first.');
  }
}

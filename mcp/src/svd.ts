import { stripAnsi } from './command.js';
import { flagSpaces, readFlags, type FlagRecord } from './flags.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface PeripheralRow {
  name: string;
  // of its first register.
  address: string;
  registers: number;
}

export interface RegisterReceipt {
  changed: boolean;
  // how many registers the project has now, and how many of them are new.
  registers: number;
  added: number;
  peripherals: PeripheralRow[];
}

const space = 'svd';
// the names stand before the first registers.
const headBytes = 1024 * 1024;
export const longestDevice = 200;

// the first element of an xml text, behind its declaration and comments.
function rootAt(text: string) {
  for (let at = 0; ;) {
    at += /^[\s\uFEFF]*/.exec(text.slice(at, at + 4096))![0].length;
    const [close, size] = text.startsWith('<!--', at) ? ['-->', 3] : text.startsWith('<?', at) ? ['?>', 2] : text.startsWith('<!', at) ? ['>', 1] : ['', 0];
    if (!size) return at;
    const end = text.indexOf(String(close), at);
    if (end < 0) return -1;
    at = end + size;
  }
}

// the name of the microcontroller in a register description (cmsis-svd), nothing for another file.
export function deviceOf(path: string, data: Uint8Array): string | undefined {
  if (data[0] !== 0x3c && data[0] !== 0xef && data[0]! > 0x20) return;
  const text = new TextDecoder().decode(data.subarray(0, headBytes));
  const root = rootAt(text);
  if (root < 0 || !/^<device[\s>]/i.test(text.slice(root, root + 8))) return;
  if (!/\.svd$/i.test(path) && !/<peripherals[\s>]/i.test(text)) return;
  return /<name>([^<]*)<\/name>/i.exec(text.slice(root))?.[1].trim().slice(0, longestDevice) ?? '';
}

const registersNow = (run: Run) => flagSpaces(run).some(({ name }) => name === space) ? readFlags(run, space).flags : [];
const keyOf = ({ name, offset }: FlagRecord) => name + ' ' + offset;

function peripheralsOf(flags: FlagRecord[]): PeripheralRow[] {
  const found = new Map<string, { at: bigint; registers: number }>();
  for (const { name, offset } of flags) {
    const peripheral = name.split('.', 1)[0];
    const at = BigInt(offset ?? 0);
    const known = found.get(peripheral);
    found.set(peripheral, { at: known && known.at < at ? known.at : at, registers: (known?.registers ?? 0) + 1 });
  }
  return [...found].sort(([, a], [, b]) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0)
    .map(([name, { at, registers }]) => ({ name, address: '0x' + at.toString(16), registers }));
}

// gives the registers of the file their names and descriptions. path is where the file lies for the engine, name what a person calls it.
// logged runs a command and returns what rizin logged.
export function loadRegisters(run: Run, logged: Run, path: string, name: string): RegisterReceipt {
  const before = new Set(registersNow(run).map(keyOf));
  const [, reason] = /^ERROR: (?:svd: )?(.+)/m.exec(stripAnsi(logged('svd ' + path))) ?? [];
  if (reason) throw new ToolError('invalid-pack', `Rizin cannot read ${name}: ${reason.split(path).join(name)}`);
  const flags = registersNow(run);
  const added = flags.filter(flag => !before.has(keyOf(flag))).length;
  return { changed: added > 0, registers: flags.length, added, peripherals: peripheralsOf(flags) };
}

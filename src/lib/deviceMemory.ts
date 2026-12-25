import type { TargetFacts } from '../../mcp/src/targetFacts';
import { wholeFileBytes } from '../../mcp/src/fileBytes';
import { COARSE } from './screens';

const MiB = 2 ** 20;
const GiB = 2 ** 30;

// what the page, its worker and the code of the engine take in chromium for a small file.
const PAGE = 400 * MiB;
// for each byte of code without analysis and after aa, aaa and aaaa, measured with programs that have 1 to 10 MiB of it.
const PER_CODE = [0, 12, 70, 80];

export interface Program {
  size: number;
  code: number;
  depth: number;
}

// the parts that can run, or half of a file whose parts are not known.
export function codeSize(size: number, facts?: TargetFacts): number {
  const parts = facts?.maps.filter(({ permissions }) => permissions.includes('x')) ?? [];
  return Math.min(size, parts.reduce((sum, { from, to }) => sum + Number(BigInt(to) - BigInt(from)) + 1, 0) || size / 2);
}

// a large file stays on the disk.
const held = (size: number) => size > wholeFileBytes ? 0 : size;
const engineMemory = ({ size, code, depth }: Program) => 64 * MiB + 2 * held(size) + code * PER_CODE[depth];

// says that a file will not fit, before it is opened.
export function memoryNote(program: Program, open: readonly Program[] = []): string | null {
  const engine = engineMemory(program);
  if (engine > 2 * GiB) return 'Rizin can use 2 GiB of memory in a browser, and this analysis may need more. Choose a smaller analysis depth, or no analysis.';
  // chromium rounds it, and the others don't tell. a phone or tablet counts as a small one there.
  const known = (navigator as { deviceMemory?: number }).deviceMemory;
  const device = known ?? (matchMedia(COARSE).matches ? 3 : Infinity);
  const need = open.reduce((sum, other) => sum + engineMemory(other), PAGE + 3 * held(program.size) + engine);
  // a browser gives about half of it to one page.
  if (need <= device * GiB / 2) return null;
  const ways = [open.length && 'close another file', program.depth && 'choose a smaller analysis depth', 'use a computer with more memory'];
  return `${open.length ? 'With the other open files, this' : 'This'} needs about ${(need / GiB).toFixed(1)} GiB of memory, `
    + (known ? `and this device has ${known} GiB` : 'which can be too much for a phone or tablet')
    + `. The browser may close the page. You can ${ways.filter(Boolean).join(', or ')}.`;
}

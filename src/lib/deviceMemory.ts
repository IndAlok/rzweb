import type { TargetFacts } from '../../mcp/src/targetFacts';
import { wholeFileBytes } from '../../mcp/src/fileBytes';
import { COARSE } from './screens';

const MiB = 2 ** 20;
const GiB = 2 ** 30;

// page, worker and engine code in chromium for a small file.
const PAGE = 400 * MiB;
// per byte of code: no analysis, aa, aaa, aaaa, measured on 1-10 MiB programs.
const PER_CODE = [0, 12, 70, 80];

export interface Program {
  size: number;
  code: number;
  depth: number;
}

// executable parts, or half the file when unknown.
export function codeSize(size: number, facts?: TargetFacts): number {
  const parts = facts?.maps.filter(({ permissions }) => permissions.includes('x')) ?? [];
  return Math.min(size, parts.reduce((sum, { from, to }) => sum + Number(BigInt(to) - BigInt(from)) + 1, 0) || size / 2);
}

const held = (size: number) => size > wholeFileBytes ? 0 : size;
const engineMemory = ({ size, code, depth }: Program) => 64 * MiB + 2 * held(size) + code * PER_CODE[depth];

// GiB, rounded by chromium. others don't report it, so phones and tablets count as small.
const told = () => (navigator as { deviceMemory?: number }).deviceMemory;
export const deviceMemory = () => told() ?? (matchMedia(COARSE).matches ? 3 : Infinity);

export function memoryNote(program: Program, open: readonly Program[] = []): string | null {
  const engine = engineMemory(program);
  if (engine > 2 * GiB) return 'Rizin can use 2 GiB of memory in a browser, and this analysis may need more. Choose a smaller analysis depth, or no analysis.';
  const need = open.reduce((sum, other) => sum + engineMemory(other), PAGE + 3 * held(program.size) + engine);
  // a page gets about half the device memory.
  if (need <= deviceMemory() * GiB / 2) return null;
  const ways = [open.length && 'close another file', program.depth && 'choose a smaller analysis depth', 'use a computer with more memory'];
  return `${open.length ? 'With the other open files, this' : 'This'} needs about ${(need / GiB).toFixed(1)} GiB of memory, `
    + (told() ? `and this device has ${told()} GiB` : 'which can be too much for a phone or tablet')
    + `. The browser may close the page. You can ${ways.filter(Boolean).join(', or ')}.`;
}

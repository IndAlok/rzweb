import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import type { BandView } from '@/lib/band';
import type { Work } from '@/lib/idle';
import type { RzFunction, RzSection } from '@/types/rizin';

export interface Label { text: string; x: number; width: number }

// the sections of the file that are in the view, as pixels from the left. a name shows where it fits.
export function sectionLabels(sections: readonly RzSection[], { from, to }: BandView, width: number, charWidth: number): { edges: number[]; labels: Label[] } {
  const scale = width / (to - from);
  const inFile = sections.filter(({ paddr, size }) => size > 0 && paddr < to && paddr + size > from).sort((a, b) => a.paddr - b.paddr);
  const edges = inFile.filter(({ paddr }) => paddr > from).map(({ paddr }) => Math.round((paddr - from) * scale));
  const labels: Label[] = [];
  let free = 0;
  // the wide ones choose first, so a small one does not take the room of a big one.
  const wide = [...inFile].sort((a, b) => b.size - a.size);
  const taken: Label[] = [];
  for (const { name, paddr, size } of wide) {
    const x = Math.max(0, (paddr - from) * scale);
    const room = Math.min(width, (paddr + size - from) * scale) - x;
    const needs = name.length * charWidth + 6;
    if (!name || room < needs) continue;
    if (taken.some(other => x < other.x + other.width && x + needs > other.x)) continue;
    taken.push({ text: name, x: Math.round(x), width: needs });
  }
  for (const label of taken.sort((a, b) => a.x - b.x)) {
    if (label.x < free) continue;
    labels.push(label);
    free = label.x + label.width;
  }
  return { edges: [...new Set(edges)], labels };
}

type Start = number | bigint;
// functions by their address, with their starts beside them.
export interface FunctionOrder { starts: readonly Start[]; rows: readonly RzFunction[] }

const startOf = (address: Address) => {
  const value = addressValue(address);
  return typeof value === 'string' ? BigInt(value) : value;
};

export function* functionOrder(functions: readonly RzFunction[]): Work<FunctionOrder> {
  const [starts, rows]: [Start[], RzFunction[]] = [[], []];
  let sorted = true;
  for (let i = 0; i < functions.length; i++) {
    if (i % 1024 === 1023) yield;
    const start = startOf(functions[i].offset);
    if (start === null) continue;
    if (starts.length && starts[starts.length - 1] > start) sorted = false;
    starts.push(start);
    rows.push(functions[i]);
  }
  if (sorted) return { starts, rows };
  const order = starts.map((_, i) => i).sort((a, b) => starts[a] < starts[b] ? -1 : starts[a] > starts[b] ? 1 : 0);
  return { starts: order.map(i => starts[i]), rows: order.map(i => rows[i]) };
}

// the function at an address and the section of a file offset, for the words beside the pointer.
export function functionAt({ starts, rows }: FunctionOrder, address: Address | null) {
  const value = address === null ? null : startOf(address);
  if (value === null) return null;
  let [low, high] = [0, starts.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (starts[middle] <= value) low = middle + 1; else high = middle;
  }
  const fn = rows[low - 1];
  return fn && BigInt(value) - BigInt(starts[low - 1]) < BigInt(fn.size) ? fn : null;
}

export const sectionAt = (sections: readonly RzSection[], offset: number) =>
  sections.find(({ paddr, size }) => offset >= paddr && offset < paddr + size);

// the keys of a slider. big steps are a tenth of what is shown.
export function sliderStep(key: string, offset: number, { from, to }: BandView, size: number, shift: boolean): number | null {
  const small = Math.max(1, Math.round((to - from) / 400));
  const steps: Record<string, number> = {
    ArrowLeft: -small, ArrowDown: -small, ArrowRight: small, ArrowUp: small, PageDown: -Math.ceil((to - from) / 10), PageUp: Math.ceil((to - from) / 10),
  };
  if (key === 'Home') return 0;
  if (key === 'End') return size - 1;
  const step = Object.prototype.hasOwnProperty.call(steps, key) ? steps[key] : null;
  if (step === null) return null;
  return Math.max(0, Math.min(size - 1, offset + (shift ? Math.sign(step) : step)));
}

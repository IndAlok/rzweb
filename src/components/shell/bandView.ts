import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import type { BandView } from '@/lib/band';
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

// the function at an address and the section of a file offset, for the words beside the pointer.
export function functionAt(sorted: readonly { start: number; end: number; name: string }[], address: Address | null) {
  const value = address === null ? null : addressValue(address);
  if (typeof value !== 'number') return null;
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle].start <= value) low = middle + 1; else high = middle;
  }
  const fn = sorted[low - 1];
  return fn && value < fn.end ? fn : null;
}

export const sortedFunctions = (functions: readonly RzFunction[]) => functions
  .flatMap(({ offset, size, name }) => {
    const start = addressValue(offset);
    return typeof start === 'number' ? [{ start, end: start + size, name }] : [];
  })
  .sort((a, b) => a.start - b.start);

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

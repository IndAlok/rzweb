// which tabs of a row are shown. the current one always is, the others go from the end.
export function fitTabs(widths: readonly number[], room: number, more: number, current: number): number[] {
  const all = widths.map((_, i) => i);
  if (widths.reduce((sum, width) => sum + width, 0) <= room) return all;
  const kept = current >= 0 ? widths[current] : 0;
  let used = more + kept;
  const shown: number[] = [];
  for (const i of all) {
    if (i === current) { shown.push(i); continue; }
    if (used + widths[i] > room) break;
    used += widths[i];
    shown.push(i);
  }
  return shown.includes(current) || current < 0 ? shown : [...shown, current];
}

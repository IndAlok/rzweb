const hex = (value: number) => value.toString(16).padStart(2, '0');

// a colour of the active theme, such as cssVarHex('--ink'), for libraries that take no css variables.
export function cssVarHex(name: string): string {
  const parts = getComputedStyle(document.documentElement).getPropertyValue(name).trim().split(/\s+/).map(Number);
  return parts.length === 3 && parts.every(part => part >= 0 && part <= 255) ? '#' + parts.map(hex).join('') : '#000000';
}

// a colour with a part of another one in it. both are written as #rrggbb.
export function mixed(color: string, other: string, part: number): string {
  const at = (text: string, i: number) => parseInt(text.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map(i => hex(Math.round(at(color, i) * (1 - part) + at(other, i) * part))).join('');
}

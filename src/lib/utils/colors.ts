const hex = (value: number) => value.toString(16).padStart(2, '0');

// a colour of the active theme, such as cssVarHex('--ink'), for libraries that take no css variables.
export function cssVarHex(name: string): string {
  const parts = getComputedStyle(document.documentElement).getPropertyValue(name).trim().split(/\s+/).map(Number);
  return parts.length === 3 && parts.every(part => part >= 0 && part <= 255) ? '#' + parts.map(hex).join('') : '#000000';
}

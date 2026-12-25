let context: CanvasRenderingContext2D | null | undefined;

function width(text: string, font: string): number {
  context ??= document.createElement('canvas').getContext('2d');
  if (!context) return 0;
  context.font = '100px ' + font;
  return context.measureText(text).width;
}

// why the listing would look wrong in this font, or nothing.
export function fontProblem(name: string, measure = width): string | undefined {
  const safe = name.replace(/["\\]/g, '').trim();
  if (!safe) return undefined;
  const text = 'mmmmiiii0123';
  if (['monospace', 'serif'].every(other => measure(text, `"${safe}", ${other}`) === measure(text, other))) return 'This browser finds no font with this name.';
  if (measure('iiii', `"${safe}"`) !== measure('MMMM', `"${safe}"`)) return 'Its letters differ in width, so columns do not line up.';
  return undefined;
}

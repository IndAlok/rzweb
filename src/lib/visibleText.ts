// invisible, line altering, unfonted and lone surrogate characters.
// whole pairs match too, else safari before 18 resumes mid pair and sees half.
const hidden = /([\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Cn}\p{Co}]+)|[\u{10000}-\u{10ffff}]/gu;
// one per match, for editor cursors. tabs stay visible.
export const hiddenSign = /((?!\t)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Cn}\p{Co}])|[\u{10000}-\u{10ffff}]/gu;
const short: Record<string, string> = { '\0': '\\0', '\t': '\\t', '\n': '\\n', '\r': '\\r' };

export function escape(character: string) {
  const code = character.codePointAt(0)!;
  const hex = code.toString(16);
  return short[character] ?? (code < 0x100 ? '\\x' + hex.padStart(2, '0') : code < 0x10000 ? '\\u' + hex.padStart(4, '0') : `\\u{${hex}}`);
}

// every second part is an escape of invisible characters.
export function visibleParts(text: string) {
  if (/^ +$/.test(text)) return ['', '\\x20'.repeat(text.length), ''];
  const parts: string[] = [];
  let from = 0;
  for (const { 1: found, index } of text.matchAll(hidden)) {
    if (!found) continue;
    parts.push(text.slice(from, index), Array.from(found, escape).join(''));
    from = index + found.length;
  }
  return [...parts, text.slice(from)];
}

export const visibleText = (text: string) => visibleParts(text).join('');

// curly quotes, as straight ones would read as a string.
export const quotedOriginal = (name: string) => `“${visibleText(name)}”`;

export const visibleLine = (line: string) => line.trim() && visibleText(line.replace(/\t/g, ' '));

export const visibleLines = (text: string) => text.split(/\r?\n/).map(visibleLine).join('\n');

// collapses blank lines that would push the end out of sight.
export const decidedText = (text: string) => visibleLines(text).replace(/\n{5,}/g, ({ length }) => `\n[${length - 1} empty lines]\n`);

export function hiddenIn(text: string) {
  const found = text.split('\n').flatMap((line, i) => {
    const parts = visibleParts(line.replace(/[\t\r]/g, ' ')).filter((_, k) => k % 2);
    return /^ *$/.test(line) || !parts.length ? [] : [parts.join(' ') + (text.includes('\n') ? ` in line ${i + 1}` : '')];
  });
  return found.slice(0, 5).join(', ') + (found.length > 5 ? ` and in ${found.length - 5} more lines` : '');
}

// rtl letters reorder following numbers and signs.
export const turnsLine = (text: string) => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\ud802\ud803\ud83a\ud83b]/.test(text);

// double width in monospace fonts.
const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/gu;

export const placesOf = (text: string) => /^[ -~]*$/.test(text) ? text.length : Array.from(text).length + (text.match(wide)?.length ?? 0);

export function fitting(text: string, places: number) {
  let end = 0;
  for (const letter of text) {
    places -= placesOf(letter);
    if (places < 0) break;
    end += letter.length;
  }
  return text.slice(0, end);
}

export const cutText = (text: string, most: number) => placesOf(text) > most ? fitting(text, most - 1) + '…' : text;

export const nameTitle = (name: string, original?: string) => visibleText(name) + (original ? '\nOriginal name: ' + visibleText(original) : '');

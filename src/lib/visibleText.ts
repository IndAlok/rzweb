// characters that change the line or cannot be seen, and single halves of a pair.
const hidden = /([\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+)/u;
const short: Record<string, string> = { '\0': '\\0', '\t': '\\t', '\n': '\\n', '\r': '\\r' };

function escape(character: string) {
  const code = character.codePointAt(0)!;
  const hex = code.toString(16);
  return short[character] ?? (code < 0x100 ? '\\x' + hex.padStart(2, '0') : code < 0x10000 ? '\\u' + hex.padStart(4, '0') : `\\u{${hex}}`);
}

// a text in pieces. every second one is an escape for characters that nobody would see.
export const visibleParts = (text: string) => /^ +$/.test(text) ? ['', '\\x20'.repeat(text.length), '']
  : text.split(hidden).map((part, i) => i % 2 ? Array.from(part, escape).join('') : part);

export const visibleText = (text: string) => visibleParts(text).join('');

// a line of code or of a comment. its tabs are only space.
export const visibleLine = (line: string) => line.trim() && visibleText(line.replace(/\t/g, ' '));

// a message of several lines.
export const visibleLines = (text: string) => text.split(/\r?\n/).map(visibleLine).join('\n');

// letters that are read from right to left turn numbers and signs behind them around.
export const turnsLine = (text: string) => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\ud802\ud803\ud83a\ud83b]/.test(text);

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

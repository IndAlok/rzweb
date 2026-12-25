// Preserve wide Rizin integers in portable JSON without relying on reviver
// context.source, which is unavailable in some supported browser engines.
export function parseNativeJson(text: string) {
  const strings = /"[^"\\]*(?:\\.[^"\\]*)*"/g;
  let [open, end, copied] = [-1, 0, 0];
  let wide = '';
  for (const { 0: digits, index } of text.matchAll(/[1-9]\d{15,}(?![\d.eE])/g)) {
    if (Number.isSafeInteger(Number(digits))) continue;
    const at = text[index - 1] === '-' ? index - 1 : index;
    // a letter before the quote: it ends a key, and this is a value. anywhere else the digits can be part of a string.
    if (!/\w":$/.test(text.slice(Math.max(0, at - 3), at))) {
      while (end <= at && open < at) {
        const string = strings.exec(text);
        [open, end] = string ? [string.index, strings.lastIndex] : [Infinity, Infinity];
      }
      if (open < at || (at && !/[\s,:[]/.test(text[at - 1]))) continue;
    }
    wide += text.slice(copied, at) + '"' + text.slice(at, copied = index + digits.length) + '"';
  }
  return JSON.parse(wide + text.slice(copied));
}

export function list(run: (command: string) => string, command: string): unknown[] {
  const result: unknown = parseNativeJson(run(command));
  if (!Array.isArray(result)) throw new Error('Invalid native output for ' + command);
  return result;
}

// one report for each address, in their order. with sizes, an address reads "0x401000 16".
export function reportsAt(run: (command: string) => string, report: string, places: string[], sizes = false) {
  const found: Record<string, unknown>[][] = [];
  for (let i = 0; i < places.length; i += 1000) {
    const part = places.slice(i, i + 1000);
    const lists = run(`${report} ${sizes ? '@@@=' : '@@='} ${part.join(' ')}`).trim().split('\n');
    if (lists.length !== part.length) throw new Error(`Rizin did not answer ${report} for every address.`);
    for (const list of lists) found.push(parseNativeJson(list));
  }
  return found;
}

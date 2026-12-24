// Preserve wide Rizin integers in portable JSON without relying on reviver
// context.source, which is unavailable in some supported browser engines.
export function parseNativeJson(text: string) {
  if (!/\d{16}/.test(text)) return JSON.parse(text);
  const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  return JSON.parse(text.replace(tokens, token => {
    if (token.length < 16 || token.startsWith('"') || !/^-?[1-9]\d*$/.test(token)) return token;
    return Number.isSafeInteger(Number(token)) ? token : JSON.stringify(token);
  }));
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

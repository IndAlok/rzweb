type Kind = 'switch' | 'value' | 'values' | 'maybe';

export interface Option {
  kind: Kind;
  value?: string;
  text: string;
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

export function likely(name: string, known: string[]): string | undefined {
  const [best] = known.map(other => ({ other, steps: distance(name, other) })).sort((a, b) => a.steps - b.steps);
  return best && best.steps <= Math.max(2, Math.floor(name.replace(/^-+/, '').length / 3)) ? best.other : undefined;
}

export function helpText(known: Record<string, Option>, variables: Record<string, string> = {}) {
  const table = (rows: [string, string][]) => {
    const width = Math.max(...rows.map(([name]) => name.length)) + 2;
    return rows.map(([name, text]) => `  ${name.padEnd(width)}${text}\n`).join('');
  };
  const options = Object.entries(known).map(([name, { kind, value, text }]): [string, string] =>
    [name + (value ? kind === 'maybe' ? ` [${value}]` : ` <${value}>` : ''), text + (kind === 'values' ? ' Can be repeated.' : '')]);
  const named = Object.entries(variables);
  return `Options:\n${table([...options, ['--version', 'Show the version of the server and of its engine.'], ['--help', 'Show this list.']])}` + (named.length ? `\nVariables of the environment:\n${table(named)}` : '');
}

export const asksForHelp = (args: string[]) => args.some(arg => arg === '--help' || arg === '-h');
export const asksForVersion = (args: string[]) => args.includes('--version');

export const ofTests = `
  ACCESSIBILITY BENCH_PROGRAMS BENCH_RESULT BENCH_RUNS BENCH_SIZES BROWSER BROWSER_BIN CONTAINERS CONTRAST DEV DIST EXCHANGE FIXTURES KEEP_WORKERS
  LARGE_MIB LATENCY_RUNS LIMIT LINK MCP_SERVER MEMORY_MAX NATIVE NETWORK_LISTEN NETWORK_LOG OFFLINE_TEST_DIST OFFLINE_UPGRADE_FROM OLD OLDER_NATIVE
  OLDER_WASM_DIR ONLINE ORDERS OWN_BUS PAGE_LOGS PICTURES PRIVATE READER_LOG RECOVERY RELEASED_DIST SECRETS SITE SITE_LIMIT SUITE TAB_CYCLES TEST_ELF
  TOUCH TRANSLATE UNPINNED_ENGINE WINDOW WINDOWED WITHOUT WORKBENCH
`.trim().split(/\s+/);

// a near miss of a known variable stops startup, other unknown ones are returned.
export function checkVariables(env: Record<string, string | undefined>, known: string[], switches: string[]) {
  const unknown = [];
  const start = 'RZWEB_';
  const short = known.map(name => name.slice(start.length));
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(start) || ofTests.includes(name.slice(start.length))) continue;
    if (switches.includes(name) && !['', '0', '1'].includes(value!)) throw new Error(`${name} takes 1 for yes or 0 for no, not ${value}.`);
    const meant = known.includes(name) ? undefined : likely(name.slice(start.length), short);
    if (meant) throw new Error(`Unknown variable ${name}. Did you mean ${start}${meant}?`);
    if (!known.includes(name)) unknown.push(name);
  }
  return unknown;
}

export function readOptions(args: string[], known: Record<string, Option>, hint = ''): Map<string, string[]> {
  const names = Object.keys(known), found = new Map<string, string[]>();
  for (let i = 0; i < args.length; i++) {
    const [name, ...joined] = args[i].startsWith('--') ? args[i].split('=') : [args[i]];
    const kind = Object.prototype.hasOwnProperty.call(known, name) ? known[name].kind : undefined;
    if (!kind) {
      const meant = likely(name, names);
      throw new Error(`Unknown option ${name}. ` + (meant ? `Did you mean ${meant}?` : `The options are ${names.join(', ')}.${hint}`));
    }
    if (joined.length) throw new Error(kind === 'switch' ? `${name} takes no value.` : `Write ${name} and its value with a space between them, not with =.`);
    if (found.has(name) && (kind === 'value' || kind === 'maybe')) throw new Error(`${name} is given twice.`);
    const values = found.get(name) ?? [];
    found.set(name, values);
    if (kind !== 'switch' && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) values.push(args[++i]);
    else if (kind === 'values') values.push('');
  }
  return found;
}

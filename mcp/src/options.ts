// what stands behind an option: nothing, a value, or a value that can be left out.
type Kind = 'switch' | 'value' | 'values' | 'maybe';

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

// the known name that a mistyped one most likely means.
export function likely(name: string, known: string[]): string | undefined {
  const [best] = known.map(other => ({ other, steps: distance(name, other) })).sort((a, b) => a.steps - b.steps);
  return best && best.steps <= Math.max(2, Math.floor(name.replace(/^-+/, '').length / 3)) ? best.other : undefined;
}

// the options of a start by name, each with its values. one that is not known, not complete or given twice ends the start.
export function readOptions(args: string[], known: Record<string, Kind>, hint = ''): Map<string, string[]> {
  const names = Object.keys(known), found = new Map<string, string[]>();
  for (let i = 0; i < args.length; i++) {
    const [name, ...joined] = args[i].startsWith('--') ? args[i].split('=') : [args[i]];
    const kind = Object.hasOwn(known, name) ? known[name] : undefined;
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

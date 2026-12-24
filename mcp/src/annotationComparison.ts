import { functionVariables, type FunctionLike } from './analysisModel.js';
import type { AnalysisDifference, Entry } from './semanticComparison.js';

type Row = Record<string, unknown>;

// rizin names these after their place in the frame or their register.
const automaticName = /^(?:var|arg)_?[0-9a-f]+h?(?:_\d+)?$/;

interface Variable extends Row {
  name: string;
  type: string;
  arg: boolean;
  storage: { type: string; reg?: string; stack?: number };
}

export function variablePlace({ type, reg, stack }: Variable['storage']) {
  if (type === 'reg' && reg) return reg;
  return type === 'stack' && typeof stack === 'number' ? 'stack' + (stack < 0 ? '-0x' : '+0x') + Math.abs(stack).toString(16) : type;
}

export function variableRows(functions: Row[]): Row[] {
  return functions.flatMap(fn => (functionVariables(fn as FunctionLike) as Variable[]).map(({ name, type, arg, storage }) =>
    ({ function: fn.offset, in: fn.name, name, type, kind: arg ? 'argument' : 'local', place: variablePlace(storage) })));
}

export interface VariablePair {
  baseline: Entry[];
  current: Entry[];
  // the frame is the same, so a place belongs to one variable on both sides.
  sameFrame: boolean;
}

// variables belong together inside of one function. a longer frame moves them and gives those without a name of their own another one.
export function compareVariables(pairs: VariablePair[]): AnalysisDifference[] {
  return pairs.flatMap(({ baseline, current, sameFrame }) => {
    const rows: AnalysisDifference[] = [];
    const right = new Set(current);
    const own = ({ data }: Entry) => String(data.name);
    const match = (left: Entry[], matchedBy: AnalysisDifference['matchedBy'], same: (a: Entry, b: Entry) => boolean) => left.filter(a => {
      const b = [...right].find(row => same(a, row));
      if (!b) return true;
      right.delete(b);
      const changes = [...(own(a) === own(b) || [a, b].every(row => automaticName.test(own(row))) ? [] : ['name']), ...(a.data.type === b.data.type ? [] : ['type'])];
      rows.push({ table: 'variables', status: changes.length ? 'changed' : a.data.place === b.data.place ? 'unchanged' : 'moved', baseline: a, current: b,
        matchedBy, ...(changes.length && { changes }) });
      return false;
    });
    const named = match(baseline, 'name', (a, b) => own(a) === own(b) && (sameFrame || !automaticName.test(own(a))));
    const left = sameFrame ? match(named, 'position', (a, b) => a.data.place === b.data.place) : named;
    const known = (row: Entry) => sameFrame || !automaticName.test(own(row));
    for (const row of left.filter(known)) rows.push({ table: 'variables', status: 'removed', baseline: row });
    for (const row of [...right].filter(known)) rows.push({ table: 'variables', status: 'added', current: row });
    return rows;
  });
}

const unnamed = /^anonymous (?:struct|union|enum) \d+$/;

// the types of the project and what they are made of. records has the members, values or target of each one.
export function typeRows(types: Row[], records: Row[]): Row[] {
  const byName = new Map(records.map(row => [row.name, row]));
  const definition = (row: Row, depth = 0): string => {
    // the number of a type without a name is only its place in the list.
    const inside = (type: string) => type.replace(/\b(struct|union|enum) (anonymous (?:struct|union|enum) \d+)\b/g, (text, kind, name) => {
      const found = byName.get(name);
      return found && depth < 8 ? kind + ' { ' + definition(found, depth + 1) + ' }' : text;
    });
    if (typeof row.type === 'string') return inside(row.type);
    return Object.entries((row.members ?? row.values ?? {}) as Record<string, string | number>)
      .map(([name, value]) => typeof value === 'number' ? name + ' = ' + value : name + ': ' + inside(value)).join(', ');
  };
  return types.flatMap(({ type: name, kind }) => {
    if (kind === 'atomic' || unnamed.test(String(name))) return [];
    return [{ name, kind, definition: definition(byName.get(name) ?? {}) }];
  });
}

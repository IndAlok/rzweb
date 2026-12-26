import { ToolError } from './toolError.js';
import { commentArgument } from './annotation.js';
import { address64, requireAddress } from './location.js';
import { parseNativeJson, reportsAt } from './nativeJson.js';

export interface FlagRecord {
  name: string;
  realname?: string;
  size?: number | string;
  offset?: number | string;
  alias?: string;
  comment?: string;
}

export interface FlagSpace {
  name: string;
  count: number;
  selected: boolean;
}

export interface FlagPage {
  space: string;
  spaces: FlagSpace[];
  flags: FlagRecord[];
}

export type FlagEdit =
  | { kind: 'add'; name: string; address: string; size: number }
  | { kind: 'alias'; name: string; expression: string }
  | { kind: 'change'; name: string; address?: string; size?: number; realname?: string; comment?: string; space?: string }
  | { kind: 'rename'; name: string; next: string }
  | { kind: 'remove'; name: string }
  | { kind: 'new-space' | 'rename-space'; name: string }
  | { kind: 'remove-space' };

type Run = (command: string) => string;
export const flagName = /^[a-zA-Z0-9_.:][a-zA-Z0-9_.:-]{0,254}$/;
const aliasExpression = /^([a-zA-Z0-9_.:]+)(?:[+-](0x[0-9a-fA-F]+|[0-9]+))?$/;

function checkName(name: string) {
  if (!flagName.test(name)) throw new ToolError('invalid-name', 'Rizin keeps only the letters a to z and A to Z, digits, dots, colons, dashes and underscores in the name of a flag or a flag space. A dash cannot come first.');
  return name;
}

function records(run: Run, command: string) {
  const data = parseNativeJson(run(command));
  if (!Array.isArray(data) || data.some(entry => typeof entry?.name !== 'string' || !entry.name))
    throw new Error('Invalid flag data from ' + command + '.');
  return data;
}

export function flagSpaces(run: Run): FlagSpace[] {
  const list = records(run, 'fslj');
  if (list.some(space => !Number.isSafeInteger(space.count) || space.count < 0 || typeof space.selected !== 'boolean'))
    throw new Error('Invalid flag space report.');
  return list;
}

function current(list: FlagSpace[]) {
  return list.find(space => space.selected)?.name ?? '*';
}

// A panel must not change the flag selection used by the terminal or a script.
export function withSpace<T>(run: Run, space: string, action: () => T): T {
  const list = flagSpaces(run);
  if (space !== '*') checkName(space);
  if (space !== '*' && !list.some(item => item.name === space)) throw new ToolError('not-found', 'Unknown flag space.');
  if (current(list) === space) return action();
  run('fss+ ' + space);
  try {
    if (current(flagSpaces(run)) !== space) throw new Error('Could not select the requested flag space.');
    return action();
  } finally {
    run('fss-');
    // eslint-disable-next-line no-unsafe-finally -- a space that stays changed matters more than the first error.
    if (current(flagSpaces(run)) !== current(list)) throw new Error('Could not restore the previous flag space.');
  }
}

// native names a place by all of its flags, whichever space is chosen.
export function flagsAt(run: Run, places: string[]) {
  return places.length ? withSpace(run, '*', () => reportsAt(run, 'fl.j', places)) : [];
}

export function readFlags(run: Run, space = '*'): FlagPage {
  const flags: FlagRecord[] = withSpace(run, space, () => records(run, 'flj'));
  return { space, spaces: flagSpaces(run), flags };
}

function verify(success: boolean) {
  if (!success) throw new Error('Rizin did not retain the requested flag change.');
}

const inUse = 'An alias refers to this flag. Remove that alias first.';

function checkPlace(address: string, size: number, least = 1) {
  const at = address64(address);
  if (!at || !Number.isSafeInteger(size) || size < least || size > 0xffffffff ||
      BigInt(at) + BigInt(size) > 0xffffffffffffffffn)
    throw new Error('Enter an exact address and a positive 32-bit size within the address space.');
  return at;
}

// `f+` finds the flag by name and moves it in place, which keeps its color. `fL`, `fm` and `fsm` act on
// the last flag at an address, and that can be another one.
function changeFlag(run: Run, scope: string, old: FlagRecord, edit: Extract<FlagEdit, { kind: 'change' }>, referred: boolean) {
  const { name, alias } = old;
  // a project can hold any text here, and below it is part of a command.
  if (alias && !aliasExpression.test(alias)) throw new Error('This alias is more than a flag and an offset. Change it in the terminal.');
  const holds = (space: string) => withSpace(run, space, () => records(run, 'flj')).some(item => item.name === name);
  const own = scope !== '*' ? scope : flagSpaces(run).find(item => holds(item.name))?.name ?? '*';
  const space = edit.space ?? own;
  const size = edit.size ?? Number(old.size);
  const from = requireAddress(alias ? run('%v ' + alias).trim() : old.offset);
  // the size of a symbol can be 0.
  const at = edit.address == null && edit.size == null ? from : checkPlace(edit.address ?? from, size, Math.min(1, Number(old.size)));
  if (at !== from && alias) throw new Error('An alias gets its address from another flag. Remove it and add a new one instead.');
  if (at !== from && referred) throw new Error(inUse);
  const realname = edit.realname ?? old.realname ?? '';
  // `fN` takes no encoded text, and a backslash before a quote would end the argument.
  if (/[\x00-\x1f\x7f]|\\(?:'|$)/.test(realname))
    throw new Error('Write the original name on one line, without a backslash at its end or before a quote.');
  const comment = edit.comment ?? old.comment ?? '';

  const leaves = space !== own;
  if (alias && leaves) run('f- ' + name);
  withSpace(run, space, () => {
    if (alias && leaves) run(`fa ${name} ${alias} @ ${at}`);
    // it joins the selected space only when its address changes.
    else if (leaves && at === from) run(`f+ ${name} ${size} @ ${at === '0x0' ? '0x1' : '0x0'}`);
    run(`f+ ${name} ${size} @ ${at}`);
  });
  if (leaves || at !== from || edit.realname != null) run(`fN ${name} '${realname.replace(/'/g, "\\'")}'`);
  if ((alias && leaves) || edit.comment != null) run(`fC ${name} ${comment ? commentArgument(comment) : "''"}`);

  const row: FlagRecord | undefined = withSpace(run, space, () => records(run, 'flj')).find(item => item.name === name);
  verify(row?.size === size && row.realname === (realname || name) && (row.comment ?? '') === comment &&
    (alias ? row.alias === alias : address64(row.offset) === at));
}

export function editFlags(run: Run, space: string, edit: FlagEdit): FlagPage {
  const { spaces: list, flags: all } = readFlags(run);
  if ('name' in edit) checkName(edit.name);
  if (edit.kind === 'new-space' || edit.kind === 'rename-space') {
    if (list.some(item => item.name === edit.name)) throw new Error('That flag space already exists.');
    if (edit.kind === 'new-space') {
      run('fss+ ' + edit.name);
      try { verify(current(flagSpaces(run)) === edit.name); } finally { run('fss-'); }
    } else {
      if (space === '*') throw new Error('Choose a single flag space.');
      withSpace(run, space, () => run('fsr ' + edit.name));
    }
    const after = readFlags(run, edit.name);
    verify(edit.kind === 'new-space' || !after.spaces.some(item => item.name === space));
    return after;
  }
  if (edit.kind === 'remove-space') {
    const selected = list.find(item => item.name === space);
    if (!selected || selected.count) throw new Error('Choose an empty flag space to remove.');
    // 0.9.1 uses the current space even when a name is supplied.
    withSpace(run, space, () => {
      verify(current(flagSpaces(run)) === space && records(run, 'flj').length === 0);
      run('fs- ' + checkName(space));
    });
    const after = readFlags(run);
    verify(!after.spaces.some(item => item.name === space));
    return after;
  }
  const available = (name: string) => {
    checkName(name);
    if (all.some(item => item.name === name)) throw new Error('That flag name is already in use.');
  };
  withSpace(run, space, () => {
    if (edit.kind === 'add') {
      available(edit.name);
      const at = checkPlace(edit.address, edit.size);
      run('f+ ' + edit.name + ' ' + edit.size + ' @ ' + at);
      const row = records(run, 'flj').find(item => item.name === edit.name);
      verify(!!row && address64(row.offset) === at && row.size === edit.size);
    } else if (edit.kind === 'alias') {
      available(edit.name);
      const expression = edit.expression.replace(/\s*([+-])\s*/, '$1').trim();
      const match = aliasExpression.exec(expression);
      if (!match || !all.some(item => item.name === match[1] && item.offset != null) ||
          (match[2] && !address64(match[2]))) throw new Error('Use an existing flag and an optional numeric offset.');
      // the listing shows an alias where it was made.
      run(`fa ${edit.name} ${expression} @ ${requireAddress(run('%v ' + expression).trim())}`);
      verify(records(run, 'flj').some(item => item.name === edit.name && item.alias === expression));
    } else if (edit.kind === 'change' || edit.kind === 'rename' || edit.kind === 'remove') {
      const old = records(run, 'flj').find(item => item.name === edit.name);
      if (!old) throw new Error('This flag no longer exists in the selected space.');
      const referred = all.some(item => item.alias?.split(/[^a-zA-Z0-9_.:]+/).includes(edit.name));
      if (edit.kind === 'change') return changeFlag(run, space, old, edit, referred);
      if (referred) throw new Error(inUse);
      if (edit.kind === 'rename') {
        available(edit.next);
        run('fr ' + edit.name + ' ' + edit.next);
      } else run('f- ' + edit.name);
      const updated = records(run, 'flj');
      verify(!updated.some(item => item.name === edit.name));
      if (edit.kind === 'rename') verify(updated.some(item => item.name === edit.next &&
        item.offset === old.offset && item.size === old.size && item.alias === old.alias));
    } else throw new Error('Unknown flag change.');
  });
  return readFlags(run, space);
}

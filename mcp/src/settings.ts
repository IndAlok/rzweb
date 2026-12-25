import { firstReason } from './command.js';
import type { ProjectText } from './functionBlocks.js';
import { parseNativeJson } from './nativeJson.js';
import { editSection } from './revision.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

// a setting of rizin. the open project keeps it.
export interface EngineSetting {
  name: string;
  type: string;
  value: string;
  // what it was when the file was opened, if it is something else now.
  opened?: string;
  options?: string[];
  // more than one option can be set. letters follow each other, words have commas between them.
  multiple?: boolean;
  description?: string;
  // why it can only be read.
  locked?: string;
}

export interface SettingReceipt {
  name: string;
  previous: string;
  value: string;
  changed: boolean;
}

// the values that the file was opened with, before its project brought others.
export interface SettingScope {
  opened: ReadonlyMap<string, string>;
  raw: boolean;
}

const lists = /^(?:asm\.features|bin\.str\.filter|emu\.skip|flirt\.sig\.(?:file|os)|rzil\.step\.events\.halt_on_exc)$/;

function lockOf(name: string, raw: boolean) {
  if (/^(?:cmd|key)\./.test(name)) return 'It can run commands, so only a command sets it.';
  if (/^(?:io|scr|log|dbg|http|tcp|rap|pdb|dir|file|prj)\.|^(?:bin\.baddr|cfg\.(?:debug|editor|plugins|user))$/.test(name)) return 'The app sets it.';
  if (raw && /^(?:(?:asm|analysis)\.(?:arch|bits|cpu)|cfg\.bigendian)$/.test(name)) return 'It was chosen when this raw file was opened.';
}

// newer engines list them in no order, and the empty text among them.
const sortOptions = (options: string[]) => options.filter(Boolean).sort(new Intl.Collator('en', { numeric: true }).compare);

// `elJ` reports every switch and every empty text as true.
export const settingValues = (run: Run) => new Map(run('elq').trimEnd().split('\n').map(line => {
  const at = line.indexOf('=');
  return [line.slice(0, at), line.slice(at + 1)];
}));

export function readSettings(run: Run, { opened, raw }: SettingScope): EngineSetting[] {
  const values = settingValues(run);
  const rows = parseNativeJson(run('elJ')) as { name: string; desc: string; flags: string; options: string[] }[];
  return rows.map(({ name, desc, flags, options }) => {
    const value = values.get(name)!;
    const locked = lockOf(name, raw);
    return {
      name, type: flags.split(',')[0], value, opened: locked || opened.get(name) === value ? undefined : opened.get(name),
      options: options.length ? sortOptions(options) : undefined, multiple: lists.test(name) || undefined, description: desc || undefined, locked,
    };
  });
}

export const changedFirst = (settings: EngineSetting[]) =>
  [...settings].sort((a, b) => Number(a.opened === undefined) - Number(b.opened === undefined));

export function findSettings(settings: EngineSetting[], text: string) {
  const wanted = text.trim().toLowerCase();
  return settings.filter(({ name, description = '' }) => `${name} ${description}`.toLowerCase().includes(wanted));
}

// pdj and pdfj name registers as the last text listing did. this one makes them follow asm.sub.reg.
export const textListing = 'pi 1';

// an option can explain itself, like '0 = do not show flag'.
export const optionValue = (option: string) => option.split(' = ')[0];

function checkValue({ name, type, options, multiple }: EngineSetting, value: string, opened?: string) {
  const refuse = (rule: string): never => { throw new ToolError('invalid-argument', `${name} ${rule}`); };
  // a backslash before a quote would end the argument.
  if (/[\x00-\x1f\x7f]|\\(?:'|$)/.test(value)) refuse('takes one line, without a backslash at its end or before a quote.');
  if (value === opened) return;
  if (type === 'bool' && !/^(?:true|false)$/.test(value)) refuse('is either true or false.');
  if (options) {
    const known = options.map(optionValue);
    const parts = !multiple ? [value] : known.every(({ length }) => length === 1) ? [...value] : value.split(',');
    if (!parts.every(part => known.includes(part))) refuse(`takes ${multiple ? 'some' : 'one'} of these: ${options.join(', ')}.`);
  } else if (type === 'integer' && !/^(?:-?\d+|0x[\da-f]+)$/i.test(value)) refuse('takes a whole number.');
  if (!value) refuse('cannot be empty, because a project does not keep an empty text.');
}

// why rizin refused `e name=value`, for which it gives no reason.
export function refusedSetting(run: Run, command: string) {
  const [, name, quoted, plain] = /^\s*e\s+([\w.]+)\s*=\s*(?:'([^']*)'|([^\s;'"]*))\s*$/.exec(command) ?? [];
  if (!name) return undefined;
  const value = quoted ?? plain;
  const setting = readSettings(run, { opened: new Map(), raw: false }).find(row => row.name === name);
  if (!setting) return `Rizin has no setting named ${name}.`;
  try {
    checkValue(setting, value);
  } catch (error) {
    return (error as Error).message;
  }
  return `Rizin does not take ${value ? `"${value}"` : 'an empty text'} for ${name}.`;
}

// rizin reports success for a name or a value that it does not take, and keeps any text where a number belongs.
// returns the step that changes it. `set` runs a command whose changes stay and returns what the engine logged.
export function prepareSetting(run: Run, project: ProjectText, scope: SettingScope, name: string, value: string): (set: Run) => Promise<SettingReceipt> {
  const setting = readSettings(run, scope).find(row => row.name === name);
  if (!setting) throw new ToolError('not-found', `Rizin has no setting named ${name}.`);
  if (setting.locked) throw new ToolError('not-permitted', `${name} cannot be changed here. ${setting.locked}`);
  checkValue(setting, value, scope.opened.get(name));
  return async set => {
    // rizin stays with x86.as when it is told to use x86, but not after another one.
    if (name === 'asm.arch' && setting.value.startsWith(value + '.')) set('e asm.arch=null');
    const log = set(`e ${name}=${/^[\w.,:+-]*$/.test(value) ? value : `'${value.replace(/'/g, "\\'")}'`}`).trim();
    let kept = settingValues(run).get(name)!;
    // rizin only replaces a platform. a project without one has none.
    if (!value && kept) {
      await project.load(editSection(project.save(), '/core/config', text => text.replace(`\n${name}=${kept}\n`, '\n')));
      kept = settingValues(run).get(name)!;
    }
    const number = (text: string) => BigInt.asUintN(64, BigInt(text));
    if (setting.type === 'integer' ? number(kept) !== number(value) : kept !== value) {
      throw new ToolError('invalid-argument', `Rizin does not take ${value ? `"${value}"` : 'an empty text'} for ${name}.${log && ' ' + firstReason(log)}`);
    }
    if (name === 'asm.sub.reg') run(textListing);
    return { name, previous: setting.value, value: kept, changed: kept !== setting.value };
  };
}

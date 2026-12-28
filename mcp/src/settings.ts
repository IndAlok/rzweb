import { firstReason, nested, statements } from './command.js';
import type { ProjectText } from './functionBlocks.js';
import { parseNativeJson } from './nativeJson.js';
import { editSection } from './revision.js';
import { cpusOf, listProcessors } from './targetFacts.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface EngineSetting {
  name: string;
  type: string;
  value: string;
  opened?: string;
  options?: string[];
  multiple?: boolean;
  description?: string;
  locked?: string;
}

export interface SettingReceipt {
  name: string;
  previous: string;
  value: string;
  changed: boolean;
}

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

// newer engines list options unordered, with an empty one.
const sortOptions = (options: string[]) => options.filter(Boolean).sort(new Intl.Collator('en', { numeric: true }).compare);

// `elJ` reports every switch and empty text as true.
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

// pdj and pdfj name registers as the last text listing did, so this applies asm.sub.reg.
export const textListing = 'pi 1';

export const optionValue = (option: string) => option.split(' = ')[0];

// their help names more values than their options.
const helped = /^(?:(?:analysis|search|zoom)\.in|asm\.platform|cfg\.fortunes\.file|graph\.gv\.format)$/;
const permissions = ['', '.r', '.w', '.x', '.rw', '.rx', '.wx', '.rwx'];

function withChoices(run: Run, setting: EngineSetting, arch: string): EngineSetting {
  const { name, options = [] } = setting;
  if (name.endsWith('.cpu')) return { ...setting, options: [...new Set([arch, ...cpusOf(run, arch)])] };
  // plugin processors are not among the options.
  if (/^(?:asm|analysis)\.arch$/.test(name)) return { ...setting, options: sortOptions([...new Set([...options, ...listProcessors(run).map(row => row.arch)])]) };
  if (!helped.test(name)) return setting;
  const named = [...run(`e ${name}=?`).matchAll(/^([\w.]+)(\[\.rwx\])?(?: +- .*)?$/gm)]
    .flatMap(([, value, any]) => any ? permissions.map(end => value + end) : [value]);
  return { ...setting, options: sortOptions([...new Set([...options, ...named, ...name === 'asm.platform' ? ['generic'] : []])]) };
}

const literal = String.raw`(?:0x[\da-fA-F]+|0b[01]+|0o[0-7]+|0t[0-2]+|0[0-7]*|[1-9]\d*(?:e\d+|[kKmMgG]|[KMG]i?B)?|[01]+b|[0-7]+o|\d[\da-fA-F]*h)`;
// rizin reads anything else as 0.
const calculation = new RegExp(String.raw`^-?${literal}\s*(?:(?:<<|>>|[-+*/%&|^])[\s(~-]*${literal}[\s)]*)*$`);
const plainNumber = /^(?:-?\d+|0x[\da-f]+)$/i;
const amountOf = (text: string) => text.startsWith('-') ? -BigInt(text.slice(1)) : BigInt(text);

// `typed` allows what a command may say too: other switch words, a calculation, nothing.
function checkValue({ name, type, options, multiple }: EngineSetting, value: string, opened?: string, typed = false) {
  const refuse = (rule: string): never => { throw new ToolError('invalid-argument', `${name} ${rule}`); };
  if (typed) {
    if (!value || type === 'bool' && /^(?:true|false|yes|no|on|off|0|1)$/i.test(value)) return;
    if (type === 'integer' && options && plainNumber.test(value)) value = String(BigInt.asUintN(64, amountOf(value)));
  }
  // a backslash before a quote would end the argument.
  if (!typed && /[\x00-\x1f\x7f]|\\(?:'|$)/.test(value)) refuse('takes one line, without a backslash at its end or before a quote.');
  if (value === opened) return;
  if (type === 'bool' && !/^(?:true|false)$/.test(value)) refuse('is either true or false.');
  if (options) {
    const known = options.map(optionValue);
    const parts = !multiple ? [value] : known.every(({ length }) => length === 1) ? [...value] : value.split(',');
    if (!parts.every(part => known.includes(part))) refuse(`takes ${multiple ? 'some' : 'one'} of these: ${options.join(', ')}.`);
  } else if (type === 'integer') {
    if (!(typed ? calculation : plainNumber).test(value)) refuse('takes a whole number.');
    if (plainNumber.test(value) && (amountOf(value) >= 1n << 64n || amountOf(value) < -(1n << 63n))) refuse('takes a whole number of up to 64 bits.');
  }
  if (!value) refuse('cannot be empty, because a project does not keep an empty text.');
}

interface Assignment {
  name: string;
  value?: string;
}

function assignments(source: string): Assignment[] {
  const parts: string[] = [];
  const whole = (text: string) => {
    const value = text.replace(/\0(\d+)\0/g, (_, at) => parts[at].replace(/^(["'])([^]*)\1$/, '$2').replace(/\\([^])/g, '$1'));
    return /`|\$\(/.test(value) ? undefined : value;
  };
  const read = (texts: string[]) => texts.flatMap(text => {
    const [, name, value] = /^([\w.]+)=([^]*)$/.exec(text) ?? [];
    return name ? [{ name, value: whole(value) }] : [];
  });
  return source.replace(nested, part => part.startsWith('#') ? '' : `\0${parts.push(part) - 1}\0`).split(/[;\r\n]/).flatMap(command => {
    // another file or project brings its own processor.
    if (/^\s*(?:o|P|\.)/.test(command)) return [{ name: 'asm.arch' }];
    const [, given = ''] = /^\s*e\s+([^@~|>]*)/.exec(command) ?? [];
    const held = [...command.matchAll(/@\s*(?:e:([^\s@~|>]+)|a:([\w.]+))/g)].flatMap(([, list, arch]) => arch ? [{ name: 'asm.arch', value: arch }] : read(list.split(',')));
    // an @a: processor goes with its command.
    return [...read(given.split(/\s+/)), ...held, ...(/@\s*a:/.test(command) ? [{ name: 'asm.arch' }] : [])];
  });
}

// rizin silently takes most wrong values, so check before the command runs.
export function wrongSetting(run: Run, scope: SettingScope, source: string) {
  const given = assignments(source);
  if (!given.some(({ value }) => value !== undefined)) return undefined;
  const settings = new Map(readSettings(run, scope).map(row => [row.name, row]));
  let switched = false;
  let arch: string | undefined;
  for (const { name, value } of given) {
    if (name === 'asm.arch') [switched, arch] = [true, value];
    const setting = settings.get(name);
    if (!setting || value === undefined) continue;
    if (value === '?' && (setting.type === 'string' || /^(?:asm\.(?:bits|flags\.middle)|search\.max_threads)$/.test(name))) continue;
    // a number that takes switch words, checked by rizin itself.
    if (name === 'search.str.check_ascii_freq') continue;
    if (switched && (/^asm\.(?:bits|features|platform)$/.test(name) || name.endsWith('.cpu') && !arch)) continue;
    try {
      checkValue(withChoices(run, setting, arch ?? settings.get(name.replace(/cpu$/, 'arch'))!.value), value, scope.opened.get(name), true);
    } catch (error) {
      return (error as Error).message + (statements(source).length > 1 ? ' No command was run.' : '');
    }
  }
}

export function refusedSetting(run: Run, command: string) {
  const given = assignments(command);
  const [{ name, value } = {} as Assignment] = given;
  if (given.length !== 1 || value === undefined || statements(command).length !== 1) return undefined;
  const setting = readSettings(run, { opened: new Map(), raw: false }).find(row => row.name === name);
  if (!setting) return `Rizin has no setting named ${name}.`;
  try {
    checkValue(setting, value);
  } catch (error) {
    return (error as Error).message;
  }
  return `Rizin does not take ${value ? `"${value}"` : 'an empty text'} for ${name}.`;
}

// rizin reports success for names and values it rejects, and keeps text where a number belongs.
// `set` keeps changes and returns the engine log.
export function prepareSetting(run: Run, project: ProjectText, scope: SettingScope, name: string, value: string): (set: Run) => Promise<SettingReceipt> {
  const settings = readSettings(run, scope);
  const setting = settings.find(row => row.name === name);
  if (!setting) throw new ToolError('not-found', `Rizin has no setting named ${name}.`);
  if (setting.locked) throw new ToolError('not-permitted', `${name} cannot be changed here. ${setting.locked}`);
  checkValue(withChoices(run, setting, settings.find(row => row.name === name.replace(/cpu$/, 'arch'))!.value), value, scope.opened.get(name));
  return async set => {
    // rizin keeps x86.as when told x86, unless another came between.
    if (name === 'asm.arch' && setting.value.startsWith(value + '.')) set('e asm.arch=null');
    const log = set(`e ${name}=${/^[\w.,:+-]*$/.test(value) ? value : `'${value.replace(/'/g, "\\'")}'`}`).trim();
    let kept = settingValues(run).get(name)!;
    // rizin can only replace a platform, not remove one.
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

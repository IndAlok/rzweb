import { emptyRecord, readRecord, replaceRecord, writeRecord } from './analysisRecord.js';
import type { FileBytes } from './fileBytes.js';
import { encodeProjectBundle } from './projectBundle.js';
import type { ProjectExtras } from './projectExtras.js';
import { isLarge } from './revisionImage.js';
import { editSection, projectSetting, readSection } from './revision.js';
import type { RawTarget } from './target.js';
import { ToolError } from './toolError.js';

// the project text of rizin 0.9.1, which the first releases have. it refuses the text of 0.10 as a whole.
const earlierVersion = 25;

const counted = (count: number, one: string, many = one + 's') => `${count} ${count === 1 ? one : many}`;
const spellable = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const ofC = (name: string) => name.replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/^(?=\p{N})/u, '_');

function namesOf(types: string) {
  const all = Array.from(types.matchAll(/^(.+)=(?:struct|union|enum|typedef)$/gm), ([, name]) => name);
  const taken = new Set(all);
  const names = new Map<string, string>();
  const last = new Map<string, number>();
  for (const name of all) {
    if (spellable.test(name)) continue;
    const plain = ofC(name);
    let next = plain;
    let i = last.get(plain) ?? 1;
    while (taken.has(next)) next = plain + '_' + ++i;
    last.set(plain, i);
    taken.add(next);
    names.set(name, next);
  }
  return names;
}

function renamer(names: Map<string, string>) {
  const lengths = [...new Set(Array.from(names.keys(), name => name.length))].sort((a, b) => b - a);
  return (text: string) => {
    let result = '';
    let done = 0;
    for (const { index, 0: { length } } of text.matchAll(/^(?:const )?(?:(?:struct|union|enum|typedef)[ .])?|\W(?:struct|union|enum) /gm)) {
      const at = index + length;
      if (at < done) continue;
      for (const end of lengths.map(length => at + length)) {
        const next = end > text.length || /\w/.test(text[end] ?? '') ? undefined : names.get(text.slice(at, end));
        if (next === undefined) continue;
        result += text.slice(done, at) + next;
        done = end;
        break;
      }
    }
    return result + text.slice(done);
  };
}

// 0.9.1 reads a function or array pointer as what stands before it. arrays of them keep their length.
const plainPointer = (type: string) => type.includes('(*') ? 'void *' + (/\(\*+(?!\*)\(?[^()[]*((?:\[\d*\])+)\)/.exec(type)?.[1] ?? '') : 'void';

export function forEarlier(project: Uint8Array): { rzdb: Uint8Array; lost: string[] } {
  let rename = (text: string) => text;
  let [renamed, values, writes] = [0, 0, 0];
  const pointers = new Set<string>();
  const typeOf = (type: string) => {
    const readable = rename(type);
    if (!readable.includes('(')) return readable;
    pointers.add(readable);
    return plainPointer(readable);
  };
  const typesInJson = (text: string) => text.replace(/"type":"((?:[^"\\]|\\.)*)"/g, (all, type: string) => {
    const known: string = JSON.parse(`"${type}"`);
    const next = typeOf(known);
    return next === known ? all : `"type":${JSON.stringify(next)}`;
  });
  const changes: Record<string, (text: string) => string> = {
    '/': text => text.replace(/^version=\d+$/m, 'version=' + earlierVersion),
    '/core/analysis/types': text => {
      const names = namesOf(text);
      renamed = names.size;
      if (renamed) rename = renamer(names);
      return text.split('\n').map(line => {
        const [, key, value] = /^((?:struct|union|typedef|enum)\..+?|.+)=(.*)$/s.exec(line) ?? [];
        if (!key) return line;
        const start = rename(key) + '=';
        if (key.startsWith('typedef.')) return start + typeOf(value);
        const [, type, place] = (/^(?:struct|union)\./.test(key) && /^(.*)(,\d+,\d+)$/.exec(value)) || [];
        if (place) return start + typeOf(type) + place;
        // 0.9.1 reads a value as signed, and in the browser as 32 bit.
        if (!key.startsWith('enum.') || !/^0x[0-9a-f]{8,}$/.test(value)) return start + value;
        const number = BigInt.asIntN(64, BigInt(value));
        if (number > 0x7fffffffn || number < -0x80000000n) values++;
        return start + (number < 0 ? '-0x' + (-number).toString(16) : value);
      }).join('\n');
    },
    '/core/analysis/callables': text => text.replace(/^(func\..+\.(?:arg\.\d+|ret)=)(.*)$/gm, (_, key: string, value: string) => {
      const name = key.endsWith('.ret=') ? value.length : value.lastIndexOf(',');
      return key + typeOf(value.slice(0, name)) + value.slice(name);
    }),
    // debug info variables crashed the page there. without its mark, registers became extra parameters.
    '/core/analysis/functions': text => typesInJson(text.replace(/,"origin":"DWARF"(?:,"dw_var":\d+)?/g, '')
      .replace(/^.*"debuginfo":true.*$/gm, line => line.replace(/("type":"(?:[^"\\]|\\.)*"),"storage"/g, '$1,"kind":"variable","storage"'))),
    '/core/analysis/vars': typesInJson,
    '/core/analysis/xrefs': text => text.replace(/"type":"w"/g, () => (writes++, '"type":"d"')),
    '/core/config': text => text.replace(/^esil\.noNULL=/m, 'esil.nonull=')
      .replace(/^(?:analysis\.golang\.fcns|asm\.fcn\.signature\.location|cfg\.exit\.errorcode|cfg\.json\.status|rzil\.step\.max)=.*\n/gm, ''),
  };
  let rzdb = project;
  for (const [section, change] of Object.entries(changes)) rzdb = editSection(rzdb, section, change);
  const lost = [
    renamed && `${counted(renamed, 'type name')} that C cannot spell, now with underscores`,
    pointers.size && `${counted(pointers.size, 'type')} of pointers to functions or arrays, now void *`,
    values && counted(values, 'enum value') + ' above 0x7fffffff',
    writes && `that ${counted(writes, 'reference')} ${writes === 1 ? 'writes' : 'write'}`,
  ].filter(text => typeof text === 'string');
  return { rzdb, lost };
}

function ownParameters(functions: string) {
  const found = new Map<string, string[]>();
  for (const line of functions.split('\n')) {
    if (!line.includes('"kind":"formal_parameter"')) continue;
    const { name, vars }: { name: string; vars: { name: string; type: string; kind?: string }[] } = JSON.parse(line.slice(line.indexOf('=') + 1));
    found.set(name.replace(/^(?:sym|dbg)\./, ''), vars.filter(({ kind }) => kind === 'formal_parameter').map(({ name, type }) => type + ',' + name));
  }
  return found;
}

// 0.9.1 also loses const before a type name, and turns other characters in names into underscores.
const loosely = (parameter = '') => parameter.replace(/const /g, '').replace(/[^,]*$/, name => name.replace(/\W/g, '_'));

// 0.9.1 saves only a signature's last parameter, and 0.10 drops such a signature. take the others from
// the freshly opened program or the function, where return type, count and last parameter agree.
export function mendSignatures(project: Uint8Array, opened: () => Uint8Array | null) {
  const broken = /^func\.((?:[^=\\\n]|\\.)+)\.arg\.0=(.*)\nfunc\.\1\.args=(0x[2-9a-f]|0x[0-9a-f]{2,})$/gm;
  if (!readSection(project, '/core/analysis/callables')?.match(broken)) return project;
  const fresh = opened();
  const known = new Map(Array.from((fresh && readSection(fresh, '/core/analysis/callables'))?.matchAll(/^(func\..+)=(.*)$/gm) ?? [], ([, key, value]) => [key, value]));
  const own = ownParameters(readSection(project, '/core/analysis/functions') ?? '');
  return editSection(project, '/core/analysis/callables', text => {
    const results = new Map(Array.from(text.matchAll(/^(func\..+\.ret)=(.*)$/gm), ([, key, value]) => [key, value]));
    return text.replace(broken, (all, name: string, last: string, count: string) => {
      const start = `func.${name}.`;
      const length = Number(count);
      const listed = known.get(start + 'args') === count && known.get(start + 'ret') === results.get(start + 'ret')
        ? Array.from({ length }, (_, i) => known.get(start + 'arg.' + i) ?? '') : undefined;
      const parameters = [listed, own.get(name)].find(list => list?.length === length && loosely(list[length - 1]) === loosely(last));
      return parameters ? [...parameters.map((parameter, i) => `${start}arg.${i}=${parameter}`), start + 'args=' + count].join('\n') : all;
    });
  });
}

const withoutLoader = (image: FileBytes) => {
  const start = image.slice(0, Math.min(image.size, 0x1000));
  const view = new DataView(start.buffer, start.byteOffset, start.byteLength);
  if (start.length >= 4 && view.getUint32(0) === 0x88168858) return true;
  for (let at = 0; at + 56 <= start.length; at += 4) {
    if ((view.getUint32(at, true) & 0xffffff) === 0x4d4d4d && view.getUint16(at + 4, true) >= 56 && !view.getUint16(at + 6, true)) return true;
  }
  return false;
};

function unkept(rzdb: Uint8Array, { notes, tags, bookmarks, searches, debug, log, edits }: ProjectExtras) {
  const { files, maps, work, removed } = readRecord(rzdb);
  const debugFiles = Object.keys(debug ?? {}).length;
  return [
    notes && 'the notes of the project',
    tags?.length && counted(tags.length, 'tag'),
    bookmarks?.length && counted(bookmarks.length, 'bookmark'),
    searches?.length && counted(searches.length, 'saved search', 'saved searches'),
    files.length && `the list of ${counted(files.length, 'attached file')}`,
    debugFiles && 'where the debug information came from',
    maps && 'the changed mapping of the file',
    removed.length && `that ${counted(removed.length, 'function')} ${removed.length === 1 ? 'was' : 'were'} removed by hand, a new analysis finds ${removed.length === 1 ? 'it' : 'them'} again`,
    work?.items.length && `${counted(work.items.length, 'note')} waiting for ${work.items.length === 1 ? 'its place' : 'their places'}`,
    edits?.edits.length && `the undo list of ${counted(edits.edits.length, 'byte edit')}`,
    log?.length && 'the list of changes',
  ].filter(text => typeof text === 'string');
}

interface PresentProject {
  name: string;
  rzdb: Uint8Array;
  original: { size: number };
  image: FileBytes;
  target?: RawTarget;
  loadBase?: string;
  startOptions?: object;
  extras?: ProjectExtras;
}

export function packEarlier({ name, rzdb, original, image, target, loadBase, startOptions, extras = {} }: PresentProject) {
  const refuse = (reason: string): never => { throw new ToolError('unsupported', reason); };
  if (target || loadBase) refuse('The older format cannot store the address mapping of this project.');
  if (startOptions) refuse('The older format cannot store the start options of this project.');
  if (isLarge(original, image)) refuse('The older format can hold a file of up to 100 MiB.');
  const arch = projectSetting(rzdb, 'asm.arch');
  if (arch === 'luac' || arch === 'pyc') refuse(`Older releases cannot open saved projects of ${arch === 'pyc' ? 'Python' : 'Lua'} files.`);
  if (withoutLoader(image)) refuse('Older releases cannot read MediaTek images.');
  const earlier = forEarlier(rzdb);
  const lost = [...unkept(rzdb, extras), ...earlier.lost];
  let text = earlier.rzdb;
  if (lost.length) {
    const bare = replaceRecord(text, emptyRecord());
    const note = new TextEncoder().encode(`/rzweb/earlier\n${lost.map((what, i) => `lost.${i + 1}=${what}\n`).join('')}\n`);
    const joined = new Uint8Array(bare.length + note.length);
    joined.set(bare);
    joined.set(note, bare.length);
    text = writeRecord(joined, readRecord(rzdb));
  }
  return { data: encodeProjectBundle(name, image.whole(), text), lost };
}

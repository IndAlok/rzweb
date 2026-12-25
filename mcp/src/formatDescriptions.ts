import { requireAddress, requireMapped, type Address } from './location.js';
import { stripAnsi } from './command.js';
import { parseNativeJson } from './nativeJson.js';
import type { DataFile, ReferenceData } from './referenceData.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface FormatQuery {
  source?: string;
  name?: string;
  address?: Address;
}

export interface FormatSource {
  source: string;
  formats: { name: string; definition: string }[];
}

export interface FormatReading {
  source: string;
  name: string;
  definition: string;
  address: string;
  size: number;
  fields: unknown[];
  // the same as rizin prints it, with the names of the values.
  text: string;
}

const listed = (run: Run) => stripAnsi(run('pfn')).split('\n').flatMap(line => {
  const [, name, definition] = /^(.+?) "(.*)"$/.exec(line) ?? [];
  return name ? [{ name, definition }] : [];
});

// the format files of an attached file, under the names that readFormats lists.
export const attachedFormats = (path: string, { formats }: ReferenceData): DataFile[] =>
  formats.map(format => ({ ...format, path: format.path === path ? path : path + '/' + format.path }));

// the names that the project gives its files can hold anything, so rizin gets them under others.
export const stagedFormats = (own: DataFile[]): DataFile[] => own.map(({ data }, i) => ({ path: 'format-' + i, data }));

// loading a description adds types, so this belongs in an engine that is thrown away. own holds the format files of the project.
export function readFormats(run: Run, folder: string, own: DataFile[], { source: wanted, name, address }: FormatQuery): FormatSource[] | FormatReading {
  const known = new Set(listed(run).map(row => row.name));
  const load = (source: string, file: string) => {
    run('pfo ' + file);
    const formats = listed(run).filter(row => !known.has(row.name));
    return { source, file, formats };
  };
  const found: (FormatSource & { file: string })[] = [];
  const add = (source: string, file: string) => {
    const loaded = load(source, file);
    // two sources can use the same names.
    for (const format of loaded.formats) run('pf- ' + format.name);
    if (loaded.formats.length) found.push(loaded);
  };
  for (const source of stripAnsi(run('pfo')).split('\n').filter(Boolean).sort()) {
    try {
      add(source, source);
    } catch { /* rizin lists a folder here that it cannot read. */ }
  }
  for (const [i, { path }] of own.entries()) add(path, `${folder}/format-${i}`);

  if (wanted && !found.some(({ source }) => source === wanted)) {
    throw new ToolError('not-found', `There is no format source ${wanted}. Use one of ${found.map(({ source }) => source).join(', ')}.`);
  }
  const chosen = found.filter(({ source }) => !wanted || source === wanted);
  if (!name) return chosen.map(({ source, formats }) => ({ source, formats }));
  const holders = chosen.filter(({ formats }) => formats.some(format => format.name === name));
  if (!holders.length) throw new ToolError('not-found', `There is no format ${name}. Leave out the name for a list.`);
  // a source can load another one, which then has the same formats.
  if (new Set(holders.map(({ formats }) => formats.find(format => format.name === name)!.definition)).size > 1) throw new ToolError('invalid-argument', `${name} is in ${holders.map(({ source }) => source).join(' and ')}. Name one as the source.`);
  if (address == null) throw new ToolError('invalid-argument', 'Give the address where the record starts.');
  const [{ source, file }] = holders;
  const at = requireAddress(address);
  const { definition } = load(source, file).formats.find(format => format.name === name)!;
  // the fixed part. rizin reads 0xff where nothing is mapped.
  const size = Number(run('pfs ' + name)) || 1;
  requireMapped(parseNativeJson(run('omlj')) as unknown[], at, size, 'r');
  const fields = parseNativeJson(run(`pf.j ${name} @ ${at}`)) as unknown[];
  return { source, name, definition, address: at, size, fields, text: stripAnsi(run(`pf. ${name} @ ${at}`)).trimEnd() };
}

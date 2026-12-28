import { describeSide, outdatedDepth, type ComparedTarget } from './comparedSide.js';
import type { Runs } from './passes.js';
import { hashFields } from './revisionImage.js';
import { readTarget } from './semanticComparison.js';
import type { EngineSetting } from './settings.js';
import { sha256 } from './sha256.js';
import type { TableContent } from './tableContent.js';
import type { RawTarget } from './target.js';

export interface ExportedProject {
  name: string;
  sha256?: string;
  changedBlocks?: string;
  size: number;
  original?: string;
  revision: string | null;
  unsaved?: true;
  depth: number;
  outdated?: number;
  settings?: Record<string, string>;
  engine: { version?: string; build?: string };
  savedBy?: string;
  target?: ComparedTarget;
}

export interface ExportSource {
  project: ExportedProject;
  baseline?: ExportedProject;
  summary?: string;
  warnings?: string[];
  notes?: string;
  comparison?: ExportPart;
}

export interface ExportPart {
  source: ExportSource;
  table: ExportedTable;
  content: TableContent;
}

export interface ExportedTable {
  table: string;
  command?: string;
  origin?: string;
  options?: Record<string, string | number | boolean | null | undefined>;
  filter?: string;
  sort?: { column: string; descending: boolean };
  part?: string;
  leftOut?: string[];
}

const settingValue = (value: string) => /[\\/]/.test(value) ? '(local path)' : value;

export function exportedProject(run: (command: string) => string, { hash, original, dirty, settings, target, runs, ...facts }:
  Pick<ExportedProject, 'name' | 'size' | 'revision' | 'depth' | 'engine'> &
  { hash: string; original: string; dirty: boolean; settings: EngineSetting[]; target?: RawTarget; runs: Runs }): ExportedProject {
  const outdated = outdatedDepth(run, facts.depth, runs);
  const changed = settings.flatMap(({ name, value, opened }): [string, string][] => opened === undefined ? [] : [[name, settingValue(value)]]);
  return { ...facts, ...(outdated !== undefined && { outdated }), ...hashFields(hash), ...(original && hash !== original && { original }), ...(dirty && { unsaved: true }),
    ...(changed.length && { settings: Object.fromEntries(changed) }), target: readTarget(run, target) };
}

const count = (value: number) => value.toLocaleString('en-US');

const fenceFor = (text: string, shortest: number) => '`'.repeat(Math.max(shortest, 1 + Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length))));

// names from a file can hold anything. as code, none of it is markup.
export function code(text: string) {
  const line = text.replace(/[\s\u0000-\u001f\u007f]+/g, ' ');
  const fence = fenceFor(line, 1);
  const space = /^`|`$/.test(line) ? ' ' : '';
  return line.trim() && fence + space + line + space + fence;
}

const cell = (text: string) => text.split(/\r?\n/).map(code).join('<br>').replace(/\|/g, '\\|');

const plain = (title: string) => title.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>|]/g, '\\$&');

export const markdownTable = (titles: string[], cells: (string | null)[][]) => [
  '| ' + titles.map(plain).join(' | ') + ' |', '|' + '---|'.repeat(titles.length),
  ...cells.map(row => '| ' + row.map(text => cell(text ?? '')).join(' | ') + ' |'),
];

function quoteCell(value: string | null) {
  if (value === null) return '';
  // stop spreadsheets reading a name as a formula, also in cells split off at ; or tabs.
  const literal = (/^(?:[\t\r\n]|\s*[=+@＝＋－＠-])/.test(value) ? "'" + value : value)
    .replace(/(\r\n|[;\t\r\n])(?=[^\S\t\r\n]*[=+@＝＋－＠-])/g, "$1'");
  return '"' + literal.replace(/"/g, '""') + '"';
}

export const csvTable = (titles: string[], cells: (string | null)[][]) =>
  [titles, ...cells].map(row => row.map(quoteCell).join(',')).join('\r\n') + '\r\n';

const buildName = (key: string) => key.slice(key.indexOf(':') + 1);

export function projectLines(title: string, project: ExportedProject) {
  const { name, size, sha256: hash, changedBlocks, original, revision, unsaved, depth, outdated, settings, engine, savedBy, target } = project;
  return [
    '- ' + title + ': ' + code(name) + ', ' + count(size) + ' bytes' + (hash ? ', SHA-256 ' + hash : ''),
    ...(original ? ['- The bytes were changed. SHA-256 of the original file ' + original + (changedBlocks ? ', of the changed blocks ' + changedBlocks : '')] : []),
    '- Read as: ' + describeSide(target, { depth, outdated }),
    '- Revision: ' + (revision ?? 'none') + (unsaved ? ', with later changes that are not saved' : ''),
    ...(settings ? ['- Settings: ' + Object.entries(settings).map(([name, value]) => code(name + '=' + value)).join(', ')] : []),
    '- Engine: Rizin' + (engine.version ? ' ' + engine.version : '') + (engine.build ? ', build ' + buildName(engine.build) : '')
      + (savedBy && savedBy !== engine.build ? '. The revision was saved by build ' + buildName(savedBy) : ''),
  ];
}

function describe({ source: { comparison: _, ...source }, table: { options = {}, ...table }, content }: ExportPart) {
  const chosen = Object.entries(options).flatMap(([title, value]): [string, string][] => value == null || value === '' || value === false ? [] : [[title, String(value)]]);
  return { schema: 1, ...source, ...table, ...(chosen.length && { options: Object.fromEntries(chosen) }), rows: content.records.length };
}

function manifestLines({ project, baseline, summary, warnings, notes, command, origin, options, filter, sort, part, leftOut, rows }: ReturnType<typeof describe>) {
  const fence = fenceFor(notes ?? '', 3);
  return [
    ...(baseline ? projectLines('Baseline', baseline) : []), ...projectLines(baseline ? 'This project' : 'File', project),
    ...(command || origin ? ['- Source: ' + [origin, command && code(command)].filter(Boolean).join(', ')] : []),
    ...Object.entries(options ?? {}).map(([name, value]) => '- ' + name + ': ' + code(value)),
    ...(filter ? ['- Filter: ' + code(filter)] : []),
    ...(sort ? ['- Sorted by: ' + plain(sort.column) + (sort.descending ? ', descending' : '')] : []),
    '- Rows: ' + count(rows) + (part ? ', ' + part : ''),
    ...(leftOut?.length ? ['- Left out: ' + leftOut.join(', ')] : []),
    ...(summary ? ['', summary] : []), ...(warnings ?? []).flatMap(text => ['', '> ' + text]),
    ...(notes ? ['', '## Notes', '', fence, ...notes.split(/\r?\n/), fence] : []),
  ];
}

export const exportFormats = { json: 'JSON', csv: 'CSV', md: 'Markdown' } as const;
export type ExportFormat = keyof typeof exportFormats;

const utf8 = (text: string) => new TextEncoder().encode(text);
export const jsonFile = (value: unknown) => utf8(JSON.stringify(value, null, 2) + '\n');
export const exportName = ({ table, part }: ExportedTable) => [table, part].filter(Boolean).join('-').toLowerCase().replace(/ /g, '-');

export async function exportTable(format: ExportFormat, name: string, source: ExportSource, table: ExportedTable, content: TableContent): Promise<Record<string, Uint8Array>> {
  const parts = [{ source, table, content }, ...(source.comparison ? [source.comparison] : [])].map(part => ({ manifest: describe(part), content: part.content }));
  if (format === 'json') {
    const [first, comparison] = parts.map(({ manifest, content }) => ({ manifest, rows: content.records }));
    return { [name]: jsonFile({ ...first, comparison }) };
  }
  if (format === 'md') {
    return { [name]: utf8(parts.map(({ manifest, content: { titles, cells } }) =>
      ['# ' + plain(manifest.table), '', ...manifestLines(manifest), '', ...markdownTable(titles, cells), ''].join('\n')).join('\n')) };
  }
  const files: Record<string, Uint8Array> = {};
  for (const { manifest, content } of parts) {
    const file = manifest === parts[0].manifest ? name : name.replace(/\.csv$/i, '-comparison$&');
    const data = files[file] = utf8(csvTable(content.titles, content.cells));
    files[file + '.manifest.json'] = jsonFile({ ...manifest, files: { [file]: { sha256: await sha256(data), size: data.length } } });
  }
  return files;
}

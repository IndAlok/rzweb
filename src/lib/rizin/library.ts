import type { RzwebContext } from '../context/types';
import { readRecord } from '../../../mcp/src/analysisRecord';
import { packEarlier } from '../../../mcp/src/earlierProject';
import { checkWorkspace, packProject } from '../../../mcp/src/projectExtras';
import { address64 } from '../../../mcp/src/location';
import { projectName } from '../../../mcp/src/names';
import { FileBytes } from '../../../mcp/src/fileBytes';
import { checkOpenedWith } from '../../../mcp/src/startOptions';
import { validateTarget } from '../../../mcp/src/target';
import { sameProject } from '../../../mcp/src/revision';
import { isLarge } from '../../../mcp/src/revisionImage';
import { computeFileHash } from './analysisCache';
import { joinParts, toBlob } from './blobSource';
import { createContext, getArtifact, getProjectData, getRevision, hasArtifact, listContextsForHash, listRevisionMeta, openOriginal, putArtifact, readWorkspace } from './contextStore';
import { inWorker, type ReadOptions } from './fileImport';
import { checkEnding, checkOrigin, decodeProjectBundle, isDepth, type ProjectBundle } from './projectBundle';
import { importProjectContext, openProject, storeFile, unpackProject } from './projectImport';
import { placeText, reasonOf } from './projectInfo';
import { collectBytes } from './sessionFiles';
import { readZip, writeZip, type ZipEntry } from './zip';

export { filterProjects, originalOf, originText, parseTags, placeText, reasonOf } from './projectInfo';

// what an export may hold in memory. firefox needs almost three times as much while it saves the zip. large files stay in the store.
const MEMORY_LIMIT = 2 ** 30;

export interface SkippedProject {
  name: string;
  reason: string;
}

export const skippedText = (rows: SkippedProject[]) => rows.map(({ name, reason }) => name + ': ' + reason).join('\n');

export const lostText = (rows: { name: string; lost: string[] }[]) => rows.map(({ name, lost }) => name + ': ' + lost.join(', ')).join('\n');

const inMB = (bytes: number) => Math.round(bytes / 2 ** 20) + ' MiB';

async function packSaved(ctx: RzwebContext, legacy: boolean) {
  const workspace = await readWorkspace(ctx.id);
  const original = await openOriginal(ctx.artifactHash);
  const rev = ctx.currentRevisionId ? await getRevision(ctx.currentRevisionId, original) : undefined;
  if (ctx.currentRevisionId && rev?.contextId !== ctx.id) throw new Error('The saved revision is missing.');
  if (!original) throw new Error('The original file is missing.');
  const image = rev?.image ?? original;
  if (!rev && (ctx.files || ctx.work)) throw new Error('Its files and notes are only listed so far. Open it once, then export it.');
  if (!rev) return { file: toBlob(image), extension: '.bin', workspace };
  if (legacy) {
    const { data, lost } = packEarlier({ ...ctx, rzdb: rev.rzdb, original, image, extras: { ...workspace, edits: rev.editHistory } });
    return { file: joinParts([data]), extension: '.rzwebprj', workspace, lost };
  }
  const attached = await collectBytes(readRecord(rev.rzdb).files, async hash => (await getArtifact(hash))?.data);
  const file = joinParts(await packProject({
    name: ctx.name, rzdb: rev.rzdb, original, image, stored: rev.stored, extras: { ...workspace, edits: rev.editHistory, attached },
    metadata: {
      runtime: 'saved revision', runtimeKey: rev.identity?.runtimeKey, originalHash: ctx.artifactHash, editedFrom: ctx.editedFrom,
      origin: ctx.origin, ending: ctx.ending, target: ctx.target, options: ctx.options, analysisKey: rev.analysisKey, achievedDepth: rev.achievedDepth ?? 0, analysisDepth: ctx.analysisDepth,
    },
  }));
  return { file, extension: '.rzwebprj', workspace: { tags: workspace.tags, bookmarks: workspace.bookmarks } };
}

async function bytesInMemory(ctx: RzwebContext) {
  const head = (await listRevisionMeta(ctx.id)).find((row) => row.id === ctx.currentRevisionId);
  const attached = new Map(head?.files?.map(({ hash, size }) => [hash, size]));
  return (isLarge({ size: ctx.fileSize }) ? 0 : ctx.fileSize) + (head?.payloadBytes ?? 0) + [...attached.values()].reduce((sum, size) => sum + size, 0);
}

interface LibraryOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

// projects.json lists every project, also the ones that could not be packed.
export async function exportLibrary(contexts: RzwebContext[], { legacy = false, signal, onProgress }: LibraryOptions & { legacy?: boolean } = {}) {
  const needed = (await Promise.all(contexts.map(bytesInMemory))).reduce((sum, bytes) => sum + bytes, 0);
  if (needed > MEMORY_LIMIT) {
    throw new Error(`These projects hold ${inMB(needed)}. One export can hold ${inMB(MEMORY_LIMIT)}. Narrow the search and export in batches.`);
  }
  const files: ZipEntry[] = [];
  const projects = [];
  const skipped: SkippedProject[] = [];
  const reduced: { name: string; lost: string[] }[] = [];
  for (const ctx of contexts) {
    signal?.throwIfAborted();
    const { name, ending, origin, target, loadBase, options, analysisDepth, pinned, archived, seek, artifactHash: originalHash, currentRevisionId: revision } = ctx;
    const entry = { name, ending, origin, target, loadBase, options, analysisDepth, pinned, archived, seek, originalHash, revision };
    let packed;
    try {
      packed = await packSaved(ctx, legacy);
    } catch (error) {
      const reason = reasonOf(error);
      skipped.push({ name, reason });
      projects.push({ ...entry, skipped: reason });
      continue;
    }
    const label = projectName(name).replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '') || 'binary';
    const path: string = String(projects.length + 1).padStart(4, '0') + '-' + label + packed.extension;
    files.push({ name: path, data: packed.file });
    const lost = packed.lost?.length ? packed.lost : undefined;
    if (lost) reduced.push({ name, lost });
    projects.push({ path, ...entry, ...packed.workspace, not_kept: lost });
  }
  files.push({ name: 'projects.json', data: new Blob([JSON.stringify(projects, null, 2)]) });
  const total = files.reduce((sum, { data }) => sum + data.size, 0);
  const data = await writeZip(files, { signal, onProgress: done => onProgress?.(done, total) });
  if (legacy) await readBack(data, files);
  return { data, exported: files.length - 1, skipped, reduced };
}

// an export that is going to replace the library is opened once before anybody relies on it.
async function readBack(zip: Blob, packed: ZipEntry[]) {
  const files = await readZip(zip);
  for (const { name, data } of packed) {
    const [written, meant] = await Promise.all([files.get(name)?.(), data].map(async file => file && new Uint8Array(await (await file).arrayBuffer())));
    const same = written && await computeFileHash(written) === await computeFileHash(meant!);
    if (!same || name.endsWith('.rzwebprj') && !decodeProjectBundle(written)) throw new Error(`The export was damaged while it was written: ${name} cannot be read back. Nothing was downloaded. Try again.`);
  }
}

export const isLibraryExport = async (file: Blob) => await file.slice(0, 4).text() === 'PK\x03\x04';

async function rowsOf(files: Awaited<ReturnType<typeof readZip>>) {
  const index = await files.get('projects.json')?.();
  const rows = index && JSON.parse(await index.text());
  return Array.isArray(rows) ? rows : undefined;
}

// a zip that cannot be read or holds anything else is a file to look into.
export const isLibrary = (zip: Blob) => readZip(zip).then(rowsOf).then(rows => !!rows, () => false);

type Copies = ReadonlySet<string>;

async function findCopy(name: string, hash: string, taken: Copies, saved?: { working: string; database: string; rzdb: Uint8Array }, place?: string) {
  for (const ctx of await listContextsForHash(hash)) {
    if (ctx.name !== name || taken.has(ctx.id)) continue;
    if (!saved) {
      if (!ctx.currentRevisionId && placeText(ctx) === place) return ctx;
      continue;
    }
    const head = (await listRevisionMeta(ctx.id)).find((row) => row.id === ctx.currentRevisionId);
    const identity = head?.identity;
    if (identity?.workingHash !== saved.working) continue;
    if (identity.databaseHash === saved.database) return ctx;
    // going to another address changes the database but is no change of the project.
    const database = await getProjectData(head!.id);
    if (database && sameProject(database, saved.rzdb)) return ctx;
  }
  return undefined;
}

// the project that a project file was exported from, or imported to before, while nothing in it has changed.
export async function savedCopy({ name, binary, rzdb, metadata }: ProjectBundle, taken: Copies = new Set()) {
  const working = metadata?.workingHash ?? await computeFileHash(binary!);
  const database = metadata?.databaseHash ?? await computeFileHash(rzdb);
  for (const hash of new Set([metadata?.originalHash ?? working, working])) {
    const found = await findCopy(name, hash, taken, { working, database, rzdb });
    if (found) return found;
  }
  return undefined;
}

// a project file can hold bytes that its saved copy only lists.
export async function keepAttached(bundle: ProjectBundle) {
  const paths = new Map(readRecord(bundle.rzdb).files.map(({ sha256, path }) => [sha256, path]));
  for (const { hash, data } of (await unpackProject(bundle)).attached ?? []) {
    if (!await hasArtifact(hash)) await putArtifact(paths.get(hash)!, data);
  }
}

// taken are the projects that belong to other entries of the same export, two of them can look alike.
async function addProject(row: any, file: Blob, analysisDepth: number, options: ReadOptions, taken: Set<string>) {
  const known = (copy: RzwebContext) => { taken.add(copy.id); return false; };
  const place = { pinned: row.pinned === true, archived: row.archived === true, seek: typeof row.seek === 'string' ? row.seek : undefined };
  const bundle = await openProject(file);
  if (bundle) {
    const copy = await savedCopy(bundle, taken);
    if (copy) {
      await keepAttached(bundle);
      return known(copy);
    }
    // a v1 file has no place for notes and tags, the list beside it has them.
    const workspace = bundle.metadata ? {} : checkWorkspace(row, FileBytes.of(bundle.binary!));
    taken.add((await importProjectContext(bundle, analysisDepth, options, { ...workspace, ...place })).id);
    return true;
  }
  if (row.target) validateTarget(row.target, file.size);
  const loadBase = address64(row.loadBase) ?? undefined;
  const startWith = checkOpenedWith(row.options);
  const copy = await findCopy(projectName(row.name), row.originalHash, taken, undefined, placeText({ target: row.target, loadBase, options: startWith }));
  if (copy) return known(copy);
  const added = await storeFile(file, String(row.originalHash), row.name, options, async data => createContext({
    ...data instanceof Uint8Array ? checkWorkspace(row, FileBytes.of(data)) : await inWorker('workspace', { workspace: row, original: file }),
    ...place, name: row.name, ending: checkEnding(row.ending), data, target: row.target,
    analysisDepth: isDepth(row.analysisDepth) ? row.analysisDepth : analysisDepth,
    loadBase, options: startWith, origin: checkOrigin(row.origin),
  }));
  taken.add(added.id);
  return true;
}

export async function importLibrary(zip: Blob, analysisDepth: number, { signal, onProgress }: LibraryOptions = {}) {
  const files = await readZip(zip);
  const rows = await rowsOf(files);
  if (!rows) throw new Error('This ZIP is not an RzWeb library export.');
  let added = 0;
  let known = 0;
  const skipped: SkippedProject[] = [];
  const taken = new Set<string>();
  for (const [done, row] of rows.entries()) {
    signal?.throwIfAborted();
    onProgress?.(done, rows.length);
    const name = typeof row?.name === 'string' ? row.name : 'Project ' + (done + 1);
    try {
      if (typeof row?.name !== 'string') throw new Error('The entry has no name.');
      if (row.skipped) throw new Error('Not in the export: ' + row.skipped);
      const file = await files.get(row.path)?.();
      if (!file) throw new Error('The file is missing from the ZIP.');
      // the bar moves on while a large file is read.
      const onRead = (bytes: number) => onProgress?.(done + bytes / (file.size + 1), rows.length);
      if (await addProject(row, file, analysisDepth, { signal, onProgress: onRead }, taken)) added++;
      else known++;
    } catch (error) {
      signal?.throwIfAborted();
      skipped.push({ name, reason: reasonOf(error) });
    }
  }
  return { added, known, skipped };
}

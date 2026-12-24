import type { RzwebContext } from '../context/types';
import { readRecord } from '../../../mcp/src/analysisRecord';
import { checkWorkspace, decodeExtras, encodeExtras } from '../../../mcp/src/projectExtras';
import { address64 } from '../../../mcp/src/location';
import { projectName } from '../../../mcp/src/names';
import { FileBytes } from '../../../mcp/src/fileBytes';
import { targetLabel, validateTarget } from '../../../mcp/src/target';
import { computeFileHash } from './analysisCache';
import { createContext, getArtifact, getRevision, hasArtifact, listContextsForHash, listRevisionMeta, openOriginal, putArtifact, readWorkspace } from './contextStore';
import { checkOrigin, encodeProjectBundle, isDepth, writeProject, type ProjectBundle } from './projectBundle';
import { importProjectContext, openProject } from './projectImport';
import { collectBytes } from './sessionFiles';

export function filterProjects(contexts: RzwebContext[], query: string, archived: boolean) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return contexts
    .filter((c) => {
      const fields = [c.name, c.artifactHash, ...(c.tags ?? [])].join(' ').toLowerCase();
      return !!c.archived === archived && terms.every((term) => fields.includes(term));
    })
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
}

export function parseTags(text: string) {
  return [
    ...new Set(
      text
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ];
}

const LIBRARY_LIMIT = 256 * 1024 * 1024;
export const maxLibraryBytes = 300 * 1024 * 1024;

export interface SkippedProject {
  name: string;
  reason: string;
}

export const skippedText = (rows: SkippedProject[]) => rows.map(({ name, reason }) => name + ': ' + reason).join('\n');

export const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// how a project reads its file, when that was chosen.
export function placeText({ target, loadBase }: Pick<RzwebContext, 'target' | 'loadBase'>) {
  if (loadBase) return 'Base ' + loadBase;
  if (!target) return undefined;
  const { base, regions } = target;
  return `${targetLabel(target)} @ ${address64(base)}` + (regions ? ` · ${regions.length} regions` : '');
}

const origins = { fork: 'Fork of ', member: 'From ', import: 'Imported from ' };

// where a project came from. undefined for a file that was opened itself.
export function originText({ origin, editedFrom }: Pick<RzwebContext, 'origin' | 'editedFrom'>) {
  return [origin && origins[origin.kind] + origin.name, editedFrom && 'Edited before import, original not included']
    .filter(Boolean).join(' · ') || undefined;
}

// the bytes that a project began with, to open them again.
export async function originalOf(ctx: RzwebContext) {
  const artifact = await getArtifact(ctx.artifactHash);
  if (!artifact) throw new Error('The original file of this project is no longer stored.');
  return new File([artifact.data as BlobPart], ctx.name);
}

const inMB = (bytes: number) => Math.round(bytes / 2 ** 20) + ' MB';

async function packProject(ctx: RzwebContext, legacy: boolean) {
  const workspace = await readWorkspace(ctx.id);
  const original = await openOriginal(ctx.artifactHash);
  const rev = ctx.currentRevisionId ? await getRevision(ctx.currentRevisionId, original) : undefined;
  if (ctx.currentRevisionId && rev?.contextId !== ctx.id) throw new Error('The saved revision is missing.');
  const image = rev?.image ?? original;
  if (!image) throw new Error('The original file is missing.');
  const binary = image.whole();
  if (!rev && (ctx.files || ctx.work)) throw new Error('Its files and notes are only listed so far. Open it once, then export it.');
  if (!rev) return { file: binary, extension: '.bin', workspace };
  if (legacy) {
    if (ctx.target || ctx.loadBase) throw new Error('The older format cannot store the address mapping of this project.');
    return { file: encodeProjectBundle(ctx.name, binary, rev.rzdb), extension: '.rzwebprj', workspace };
  }
  const attached = await collectBytes(readRecord(rev.rzdb).files, async hash => (await getArtifact(hash))?.data);
  const extras = encodeExtras({ ...workspace, original, edits: rev.editHistory, attached }, image);
  const file = await writeProject(ctx.name, binary, rev.rzdb, {
    runtime: 'saved revision', runtimeKey: rev.identity?.runtimeKey, originalHash: ctx.artifactHash, editedFrom: ctx.editedFrom,
    origin: ctx.origin, target: ctx.target, analysisKey: rev.analysisKey, achievedDepth: rev.achievedDepth ?? 0, analysisDepth: ctx.analysisDepth,
  }, extras);
  return { file, extension: '.rzwebprj', workspace: { tags: workspace.tags, bookmarks: workspace.bookmarks } };
}

async function savedBytes(ctx: RzwebContext) {
  const head = (await listRevisionMeta(ctx.id)).find((row) => row.id === ctx.currentRevisionId);
  const attached = new Map(head?.files?.map(({ hash, size }) => [hash, size]));
  return ctx.fileSize + (head?.payloadBytes ?? 0) + [...attached.values()].reduce((sum, size) => sum + size, 0);
}

// projects.json lists every project, also the ones that could not be packed.
export async function exportLibrary(contexts: RzwebContext[], { legacy = false } = {}) {
  const needed = (await Promise.all(contexts.map(savedBytes))).reduce((sum, bytes) => sum + bytes, 0);
  if (needed > LIBRARY_LIMIT) {
    throw new Error(`These projects hold ${inMB(needed)}. One export can hold ${inMB(LIBRARY_LIMIT)}. Narrow the search and export in batches.`);
  }
  const { zipSync, strToU8 } = await import('fflate');
  const files: Record<string, Uint8Array> = {};
  const projects = [];
  const skipped: SkippedProject[] = [];
  let total = 0;
  for (const ctx of contexts) {
    const { name, origin, target, loadBase, analysisDepth, pinned, archived, seek, artifactHash: originalHash, currentRevisionId: revision } = ctx;
    const entry = { name, origin, target, loadBase, analysisDepth, pinned, archived, seek, originalHash, revision };
    let packed;
    try {
      packed = await packProject(ctx, legacy);
    } catch (error) {
      const reason = reasonOf(error);
      skipped.push({ name, reason });
      projects.push({ ...entry, skipped: reason });
      continue;
    }
    total += packed.file.length;
    if (total > LIBRARY_LIMIT) throw new Error('Export exceeds 256 MiB. Narrow the search and export in batches.');
    const label = projectName(name).replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '') || 'binary';
    const path: string = String(projects.length + 1).padStart(4, '0') + '-' + label + packed.extension;
    files[path] = packed.file;
    projects.push({ path, ...entry, ...packed.workspace });
  }
  files['projects.json'] = strToU8(JSON.stringify(projects, null, 2));
  return { data: zipSync(files, { level: 0 }), skipped };
}

export const isLibraryExport = (data: Uint8Array) => data[0] === 0x50 && data[1] === 0x4b && data[2] === 3 && data[3] === 4;

async function findCopy(name: string, hash: string, workingHash?: string, databaseHash?: string) {
  for (const ctx of await listContextsForHash(hash)) {
    if (ctx.name !== name) continue;
    if (!ctx.currentRevisionId && !databaseHash) return ctx;
    const head = (await listRevisionMeta(ctx.id)).find((row) => row.id === ctx.currentRevisionId);
    const identity = head?.identity;
    if (identity && identity.databaseHash === databaseHash && identity.workingHash === workingHash) return ctx;
  }
  return undefined;
}

// the project that a project file was exported from, or imported to before, while nothing in it has changed.
export async function savedCopy({ name, binary, rzdb, metadata }: ProjectBundle) {
  const working = metadata?.workingHash ?? await computeFileHash(binary);
  const database = metadata?.databaseHash ?? await computeFileHash(rzdb);
  for (const hash of new Set([metadata?.originalHash ?? working, working])) {
    const found = await findCopy(name, hash, working, database);
    if (found) return found;
  }
  return undefined;
}

// a project file can hold bytes that its saved copy only lists.
export async function keepAttached(bundle: ProjectBundle) {
  const paths = new Map(readRecord(bundle.rzdb).files.map(({ sha256, path }) => [sha256, path]));
  for (const { hash, data } of (await decodeExtras(bundle, FileBytes.of(bundle.binary))).attached ?? []) {
    if (!await hasArtifact(hash)) await putArtifact(paths.get(hash)!, data);
  }
}

async function addProject(row: any, file: Uint8Array, analysisDepth: number, signal?: AbortSignal) {
  const place = { pinned: row.pinned === true, archived: row.archived === true, seek: typeof row.seek === 'string' ? row.seek : undefined };
  const bundle = await openProject(file);
  if (bundle) {
    if (await savedCopy(bundle)) {
      await keepAttached(bundle);
      return false;
    }
    await importProjectContext(bundle, analysisDepth, signal, place);
    return true;
  }
  const hash = await computeFileHash(file);
  if (hash !== row.originalHash) throw new Error('The file does not match its hash.');
  if (await findCopy(projectName(row.name), hash)) return false;
  if (row.target) validateTarget(row.target, file.length);
  await createContext({
    ...checkWorkspace(row, FileBytes.of(file)), ...place, name: row.name, data: file, target: row.target,
    analysisDepth: isDepth(row.analysisDepth) ? row.analysisDepth : analysisDepth,
    loadBase: address64(row.loadBase) ?? undefined, origin: checkOrigin(row.origin),
  });
  return true;
}

export async function importLibrary(
  zip: Uint8Array, analysisDepth: number,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
) {
  const { unzipSync, strFromU8 } = await import('fflate');
  // one entry at a time, and none that unpacks to more than an export can hold.
  const read = (path: unknown) => {
    const found = unzipSync(zip, { filter: ({ name, originalSize }) => name === path && originalSize <= LIBRARY_LIMIT });
    return Object.values(found)[0] as Uint8Array | undefined;
  };
  const index = read('projects.json');
  const rows = index && JSON.parse(strFromU8(index));
  if (!Array.isArray(rows)) throw new Error('This ZIP is not an RzWeb library export.');
  let added = 0;
  let known = 0;
  const skipped: SkippedProject[] = [];
  for (const [done, row] of rows.entries()) {
    signal?.throwIfAborted();
    onProgress?.(done, rows.length);
    const name = typeof row?.name === 'string' ? row.name : 'Project ' + (done + 1);
    try {
      if (typeof row?.name !== 'string') throw new Error('The entry has no name.');
      if (row.skipped) throw new Error('Not in the export: ' + row.skipped);
      const file = read(row.path);
      if (!file) throw new Error('The file is missing from the ZIP or too large.');
      if (await addProject(row, file, analysisDepth, signal)) added++;
      else known++;
    } catch (error) {
      signal?.throwIfAborted();
      skipped.push({ name, reason: reasonOf(error) });
    }
  }
  return { added, known, skipped };
}

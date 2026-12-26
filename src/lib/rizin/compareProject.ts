import { compareFunctionEvidence } from '../../../mcp/src/functionComparison';
import type { ExportedProject } from '../../../mcp/src/exportManifest';
import { hashFields, imageHash } from '../../../mcp/src/revisionImage';
import { compareAnalysis, comparisonSummary, comparisonWarnings, finishComparison, unreadCode } from '../../../mcp/src/semanticComparison';
import type { Address } from './analysisModel';
import { getArtifact, getContext, getRevision } from './contextStore';
import { toBlob } from './blobSource';
import { createRizinWorker } from './RizinLoader';
import { RizinInstance } from './RizinInstance';
import type { RizinFile } from './rizinProtocol';

export interface ComparisonSource {
  contextId: string;
  revisionId: string | null;
  signal: AbortSignal;
}

async function withBaseline<R>({ contextId, revisionId, signal }: ComparisonSource,
  read: (instance: RizinInstance, saved: Partial<ExportedProject> & Pick<ExportedProject, 'depth'>) => Promise<R>) {
  const context = await getContext(contextId);
  if (!context) throw new Error('The baseline project no longer exists.');
  const artifact = await getArtifact(context.artifactHash);
  if (!artifact) throw new Error('The baseline file is missing.');
  const revision = revisionId ? await getRevision(revisionId) : null;
  if (revisionId && (!revision || revision.contextId !== context.id)) {
    throw new Error('The chosen version no longer belongs to the baseline project.');
  }
  const { artifactHash: original, name, ending, target, loadBase, options } = context;
  const hash = await imageHash(original, revision?.stored, revision?.image);
  return readCopy({ name, ending, data: revision?.image ? toBlob(revision.image) : artifact.data, target, loadBase, options }, instance => read(instance, {
    ...hashFields(hash), ...(hash !== original && { original }),
    revision: revisionId, depth: revision?.achievedDepth ?? 0, savedBy: revision?.identity?.runtimeKey,
  }), signal, revision?.rzdb);
}

type Snapshot = Awaited<ReturnType<RizinInstance['analysisSnapshot']>>;

function requireSame(before: Pick<ExportedProject, 'revision' | 'sha256' | 'changedBlocks'>, { head, imageHash }: Snapshot) {
  const { sha256, changedBlocks } = hashFields(imageHash);
  if (before.revision !== head || before.sha256 !== sha256 || before.changedBlocks !== changedBlocks) {
    throw new Error('The project changed during the comparison. Run it again.');
  }
}

export async function compareProject(current: RizinInstance, source: ComparisonSource) {
  const project = await current.exportedProject();
  const mine = await current.analysisSnapshot();
  requireSame(project, mine);
  return withBaseline(source, async (instance, side) => {
    const saved = await instance.analysisSnapshot();
    if (!saved.analysis || !mine.analysis) throw new Error('The engine did not give the names and functions of both sides. Try again.');
    const found = compareAnalysis(saved.analysis, mine.analysis);
    const unread = unreadCode(found.rows);
    const [a, b] = await Promise.all([instance.analysisSnapshot(unread.baseline), current.analysisSnapshot(unread.current)]);
    requireSame(project, b);
    const report = finishComparison(found, a.functions ?? [], b.functions ?? []);
    const baseline: ExportedProject = { ...await instance.exportedProject(), ...side, ...(side.depth && { outdated: undefined }) };
    return { report, source: { contextId: source.contextId, revisionId: source.revisionId }, project, baseline,
      summary: comparisonSummary(report), warnings: comparisonWarnings(report, baseline, project) };
  });
}

function functionEvidence({ functions: [row] = [] }: Snapshot) {
  if (!row || 'reason' in row) throw new Error(row?.reason ?? 'The engine did not return this function.');
  return row;
}

export async function compareFunctions(current: RizinInstance, source: ComparisonSource,
  addresses: { baseline: Address; current: Address }, before: ExportedProject, partners?: Map<string, string>) {
  return withBaseline(source, async instance => {
    const [a, b] = await Promise.all([
      instance.analysisSnapshot([addresses.baseline]), current.analysisSnapshot([addresses.current]),
    ]);
    requireSame(before, b);
    return compareFunctionEvidence(functionEvidence(a), functionEvidence(b), partners);
  });
}

type Read<R> = (instance: RizinInstance) => Promise<R>;

// a debug file takes as long as it is large.
export const withReadOnlyFile = <R>(file: RizinFile, read: Read<R>, signal?: AbortSignal, project?: Uint8Array, limited = true) =>
  readCopy(file, read, signal, project, limited ? 90 : undefined);

// without a limit only where the person can cancel, or where the memory ends it.
async function readCopy<R>(file: RizinFile, read: Read<R>, signal?: AbortSignal, project?: Uint8Array, seconds?: number) {
  signal?.throwIfAborted();
  const instance = new RizinInstance(await createRizinWorker({ signal }));
  const stop = () => instance.discard(new Error('Read cancelled.'));
  signal?.addEventListener('abort', stop, { once: true });
  const timer = seconds && setTimeout(() => instance.discard(new Error(
    `Rizin did not finish reading ${file.name} in ${seconds} seconds. Nothing was changed. Try again when nothing else is running.`)), seconds * 1000);
  try {
    signal?.throwIfAborted();
    await instance.open(file, { deferAnalysis: true, noAnalysis: true, enableCache: false }, project);
    const result = await read(instance);
    signal?.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    instance.discard();
  }
}

import type { RawTarget } from '../../../mcp/src/target';
import { decodeExtras } from '../../../mcp/src/projectExtras';
import type { RzwebContext } from '../context/types';
import { EditHistory } from '../../../mcp/src/editHistory';
import { FileBytes } from '../../../mcp/src/fileBytes';
import { readProject, type ProjectBundle } from './projectBundle';
import { createContext, getArtifact, recoverCachedProject } from './contextStore';
import { RizinInstance } from './RizinInstance';
import { createRizinWorker } from './RizinLoader';

// a project that was exported without its file gets it from the library.
export const openProject = (data: Uint8Array) => readProject(data, async hash => {
  const file = (await getArtifact(hash))?.data;
  return file instanceof Uint8Array ? file : undefined;
});

// opens a database in a disposable worker before it is published. returns the base when it is not the file's own.
async function validateProject(
  name: string, data: Uint8Array, rzdb: Uint8Array, target?: RawTarget, signal?: AbortSignal,
) {
  const worker = await createRizinWorker({ signal });
  const probe = new RizinInstance(worker);
  const cancel = () => probe.discard(new Error('Project validation cancelled.'));
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => probe.discard(new Error('Project validation timed out.')), 90000);
  try {
    signal?.throwIfAborted();
    await probe.open({ name, data, target }, { noAnalysis: true, enableCache: false, deferAnalysis: true }, rzdb);
    signal?.throwIfAborted();
    return probe.loadBase ?? undefined;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    probe.discard();
  }
}

// the depth is for a project file that names none.
export async function importProjectContext(
  bundle: ProjectBundle, analysisDepth: number, signal?: AbortSignal,
  library?: Pick<RzwebContext, 'pinned' | 'archived' | 'seek' | 'origin'>,
) {
  const { name, binary, rzdb, metadata } = bundle;
  const image = FileBytes.of(binary);
  const { original, edits, ...workspace } = await decodeExtras(bundle, image);
  new EditHistory().restore(edits, image);
  const loadBase = await validateProject(name, binary, rzdb, metadata?.target, signal);
  const withoutOriginal = !original && metadata?.originalHash !== metadata?.workingHash;
  return createContext({
    ...workspace, ...library, name, data: original?.whole() ?? binary, analysisDepth: metadata?.analysisDepth ?? analysisDepth, rzdb, target: metadata?.target, loadBase,
    image: original && image, editHistory: edits, origin: metadata?.origin ?? library?.origin,
    editedFrom: metadata?.editedFrom ?? (withoutOriginal ? metadata?.originalHash : undefined),
    analysisKey: metadata?.analysisKey, achievedDepth: metadata?.achievedDepth, runtimeKey: metadata?.runtimeKey,
  });
}

export function recoverLegacyContext(hash: string, timestamp: number, name: string, original?: Uint8Array) {
  return recoverCachedProject(hash, timestamp, name, validateProject, original);
}

import type { OpenedWith } from '../../../mcp/src/startOptions';
import type { RawTarget } from '../../../mcp/src/target';
import { decodeExtras, type ProjectExtras, type Workspace } from '../../../mcp/src/projectExtras';
import type { RzwebContext } from '../context/types';
import { EditHistory } from '../../../mcp/src/editHistory';
import { FileBytes } from '../../../mcp/src/fileBytes';
import { isLarge, unpackImage, type StoredImage } from '../../../mcp/src/revisionImage';
import { computeFileHash } from './analysisCache';
import { openBytes, toBlob } from './blobSource';
import { importFile, inWorker, type ReadOptions } from './fileImport';
import { projectDamaged, readProject, takeApart, type ProjectBundle } from './projectBundle';
import { createContext, getArtifact, hasArtifact, recoverCachedProject, type StoredFile } from './contextStore';
import { RizinInstance } from './RizinInstance';
import { createRizinWorker } from './RizinLoader';
import type { LoadedFile } from '@/stores/fileStore';
import { readRecord } from '../../../mcp/src/analysisRecord';
import { requireRoom } from './storageSpace';

// a project that was exported without its file gets it from the library.
export const openProject = (file: Uint8Array | Blob) => readProject(file, async hash => (await getArtifact(hash))?.data);

// opens a database in a disposable worker before it is published. returns the base when it is not the file's own.
async function validateProject(
  name: string, data: Uint8Array | Blob, rzdb: Uint8Array, target?: RawTarget, options?: OpenedWith, ending?: string, signal?: AbortSignal,
) {
  const worker = await createRizinWorker({ signal });
  const probe = new RizinInstance(worker);
  const cancel = () => probe.discard(new Error('Project validation cancelled.'));
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => probe.discard(new Error('Project validation timed out.')), 90000);
  try {
    signal?.throwIfAborted();
    await probe.open({ name, ending, data, target, options }, { noAnalysis: true, enableCache: false, deferAnalysis: true }, rzdb);
    signal?.throwIfAborted();
    return probe.loadBase ?? undefined;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    probe.discard();
  }
}

interface Unpacked extends Omit<ProjectExtras, 'original' | 'image'> {
  original: FileBytes;
  image: FileBytes;
  stored?: StoredImage;
}

// both sides of the file with everything that the project holds beside it.
export async function unpackProject(bundle: ProjectBundle): Promise<Unpacked> {
  const { binary, metadata } = bundle;
  if (binary) {
    const image = FileBytes.of(binary);
    return takeApart(async () => {
      const { original = image, edits, ...rest } = await decodeExtras(bundle, image);
      new EditHistory().restore(edits, image);
      return { ...rest, original, image, edits };
    });
  }
  const file = bundle.original ?? (await getArtifact(metadata!.originalHash!))?.data;
  if (!file) throw new Error('The original file of this project is no longer stored.');
  const { stored, ...rest } = await inWorker('beside', { bundle, original: file });
  const original = await openBytes(file);
  return { ...rest, original, image: stored ? unpackImage(stored, original) : original, stored };
}

const wrongFile = () => projectDamaged('The file does not match its hash.');

// the file is stored when the library does not have it, and only when a project takes it.
export async function storeFile<T>(file: Blob, hash: string, name: string, options: ReadOptions, take: (data: Uint8Array | StoredFile) => Promise<T>) {
  if (!isLarge(file)) {
    const data = new Uint8Array(await file.arrayBuffer());
    if (await computeFileHash(data) !== hash) throw wrongFile();
    return take(data);
  }
  if (await hasArtifact(hash)) return take({ hash, size: file.size });
  await requireRoom(name, file.size);
  return importFile(new File([file], name), options, stored => {
    if (stored.hash !== hash) throw wrongFile();
    return take(stored);
  });
}

// the depth is for a project file that names none.
export async function importProjectContext(
  bundle: ProjectBundle, analysisDepth: number, options: ReadOptions = {},
  library?: Pick<RzwebContext, 'pinned' | 'archived' | 'seek' | 'origin'> & Workspace,
) {
  const { name, binary, rzdb, metadata } = bundle;
  const { original, image, stored, edits, ...workspace } = await unpackProject(bundle);
  const edited = original !== image;
  const loadBase = await validateProject(name, binary ?? toBlob(image), rzdb, metadata?.target, metadata?.options, metadata?.ending, options.signal);
  const withoutOriginal = binary && !edited && metadata?.originalHash !== metadata?.workingHash;
  const add = (data: Uint8Array | StoredFile) => createContext({
    ...workspace, ...library, name, ending: metadata?.ending, data, original, analysisDepth: metadata?.analysisDepth ?? analysisDepth, rzdb, target: metadata?.target, options: metadata?.options, loadBase,
    image: edited ? image : undefined, stored, editHistory: edits, origin: metadata?.origin ?? library?.origin,
    editedFrom: metadata?.editedFrom ?? (withoutOriginal ? metadata?.originalHash : undefined),
    analysisKey: metadata?.analysisKey, achievedDepth: metadata?.achievedDepth, runtimeKey: metadata?.runtimeKey,
  });
  if (binary) return add(original.whole());
  const { originalHash, fileSize } = metadata!;
  return bundle.original ? storeFile(bundle.original, originalHash!, name, options, add) : add({ hash: originalHash!, size: fileSize! });
}

// a project where the browser keeps nothing. its byte edits are part of the file then.
export async function memoryFile(bundle: ProjectBundle, analysisDepth: number): Promise<LoadedFile> {
  const { name, rzdb, metadata } = bundle;
  const { image, attached = [] } = await unpackProject(bundle);
  const paths = new Map(readRecord(rzdb).files.map(({ sha256, path }) => [sha256, path]));
  return {
    id: crypto.randomUUID(), name, ending: metadata?.ending, target: metadata?.target, data: isLarge(image) ? new File([toBlob(image)], name) : image.whole(), tab: {}, size: image.size,
    loadedAt: Date.now(), temporary: true, analysisDepth: metadata?.analysisDepth ?? analysisDepth, projectData: rzdb,
    start: { attached: attached.map(({ hash, data }) => ({ hash, data, fileName: paths.get(hash)!, fileSize: data.length })) },
  };
}

export function recoverLegacyContext(hash: string, timestamp: number, name: string, original?: Uint8Array) {
  return recoverCachedProject(hash, timestamp, name, validateProject, original);
}

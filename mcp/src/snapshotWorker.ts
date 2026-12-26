import type { StagedFile } from './attachedFiles.js';
import { OutputTooLarge } from './command.js';
import type { DebugIdentity } from './debugMatch.js';
import { readDebugRecords, type CompanionRecords } from './elfCompanion.js';
import { parentPort, Worker, workerData } from 'node:worker_threads';
import { readFormats, stagedFormats, type FormatQuery } from './formatDescriptions.js';
import type { Address } from './location.js';
import { diskSource } from './diskSource.js';
import { FileBytes } from './fileBytes.js';
import { readExports, type LibraryExports } from './libraries.js';
import type { MapChanges } from './fileMaps.js';
import type { DataFile } from './referenceData.js';
import { packImage, unpackImage, type StoredImage } from './revisionImage.js';
import type { RawTarget } from './target.js';
import { WasmEngine } from './engine.js';
import { captureFunctions, type FunctionEvidence, type UnreadFunction } from './functionComparison.js';
import { evaluateInstructions, type EvaluatedCode, type StartState } from './instructionState.js';
import type { ComparedTarget } from './comparedSide.js';
import { exportedProject, type ExportedProject } from './exportManifest.js';
import { captureAnalysis, compareAnalysis, readTarget, unreadCode, type AnalysisSnapshot } from './semanticComparison.js';
import { readSettings } from './settings.js';
import { codeOf, ToolError, type ErrorCode } from './toolError.js';

interface SavedInput {
  // the code that the engine of the server runs.
  shared?: WasmEngine['shared'];
  plugins?: WasmEngine['plugins'];
  // a large file is not copied. the worker opens it and changes it the same way.
  data: Uint8Array | { path: string; changes?: StoredImage };
  target?: RawTarget;
  loadBase?: string;
  options?: import('./startOptions.js').OpenedWith;
  ending?: string;
  rzdb: Uint8Array | null;
  address?: Address;
  // the other side. its functions decide which code is read here.
  current?: AnalysisSnapshot;
  // what the library knows about this side.
  facts?: Pick<ExportedProject, 'name' | 'revision' | 'depth'> & { hash: string; original: string };
  // reads the records of a debug file. one that is read beside its program comes as debugFile.
  debug?: DebugIdentity;
  debugFile?: StagedFile;
  exports?: boolean;
  start?: StartState;
  // reads a record with a format description. maps are the changes to the mapping, for a program without its project.
  format?: FormatQuery & { own: DataFile[]; maps?: MapChanges };
}

interface SavedResult {
  analysis?: AnalysisSnapshot;
  functions?: (FunctionEvidence | UnreadFunction)[];
  target?: ComparedTarget;
  project?: ExportedProject;
  runtime?: string;
  debug?: CompanionRecords['reports'];
  evaluated?: EvaluatedCode;
  exports?: LibraryExports;
  format?: ReturnType<typeof readFormats>;
}

type Reply = { ok: true; value: SavedResult } | { ok: false; error: string; code: ErrorCode };

export async function readSavedAnalysis({ data, ...input }: Omit<SavedInput, 'data' | 'shared' | 'plugins'> & { data: FileBytes }, signal?: AbortSignal, engine?: Pick<WasmEngine, 'shared' | 'plugins'>): Promise<SavedResult> {
  // Emscripten's classic Node loader caches the module. A worker gives the
  // comparison a separate module and MEMFS without unloading the live core.
  const { source } = data;
  const workerData: SavedInput = {
    ...input, shared: engine?.shared, plugins: engine?.plugins, data: source.path ? { path: source.path, changes: packImage('', new FileBytes(source), data) } : data.whole(),
  };
  const worker = new Worker(new URL('./snapshotWorker.js', import.meta.url), { workerData });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<SavedResult>((resolve, reject) => {
      // a debug file takes as long as it is large.
      if (!input.debug) timer = setTimeout(() => reject(new Error('Rizin did not finish with the copy of the project in 90 seconds.')), 90000);
      signal?.addEventListener('abort', () => reject(new Error('Stopped.')), { once: true });
      worker.once('message', (result: Reply) => result.ok ? resolve(result.value) : reject(new ToolError(result.code, result.error)));
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error('The copy of the project ended early (' + code + ').')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

if (parentPort && workerData?.data) {
  const input: SavedInput = workerData;
  const engine = new WasmEngine(input.plugins);
  engine.shared = input.shared;
  let result: Reply;
  try {
    const { data } = input;
    let image = data instanceof Uint8Array ? FileBytes.of(data) : new FileBytes(diskSource(data.path));
    if (!(data instanceof Uint8Array) && data.changes) image = unpackImage(data.changes, image);
    await engine.openContext('saved', image, input);
    const run = (command: string) => engine.cmd(command);
    const value: SavedResult = {};
    if (input.debug) value.debug = readDebugRecords(run, input.debug);
    if (input.exports) value.exports = readExports(run);
    if (input.format) {
      const { own, maps, ...query } = input.format;
      if (maps) engine.showMaps(maps);
      value.format = engine.withFiles(stagedFormats(own), folder => readFormats(run, folder, own, query));
    }
    if (input.start) value.evaluated = evaluateInstructions(run, input.start, engine.profile().version);
    if (input.address != null) {
      value.functions = captureFunctions(run, [input.address]);
      value.target = readTarget(run, input.target);
    }
    if (input.current) {
      value.analysis = captureAnalysis(run, input.target);
      value.functions = captureFunctions(run, unreadCode(compareAnalysis(value.analysis, input.current).rows).baseline);
      if (input.facts) value.project = exportedProject(run, { ...input.facts, size: image.size, dirty: false, target: input.target, runs: engine.record.runs,
        settings: readSettings(run, engine.settingScope), engine: { version: engine.profile().version, build: engine.runtimeKey } });
    }
    result = { ok: true, value: { ...value, runtime: engine.runtimeKey } };
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error), code: error instanceof OutputTooLarge ? 'too-large' : codeOf(error) };
  } finally {
    engine.close();
  }
  parentPort.postMessage(result);
}

import '../compat';
import { guardCalls } from '../../../mcp/src/command';
import { requireAddress } from '../../../mcp/src/location';
import { debugProblem } from '../../../mcp/src/elfCompanion';
import { codeOf, type ErrorCode } from '../../../mcp/src/toolError';
import { stoppedBy } from '../../../mcp/src/ownPlugins';
import { runtimeKey } from '../../../mcp/src/stages';
import { download, verifiedRuntime } from './runtimeAssets';
import { checkSessionExports, hasPatch, laterFolder, type RuntimeManifest } from '../../../mcp/src/runtimeManifest';

import { endWhenAsked } from './endWorker';
import { EngineData } from './engineData';
import { pluginsInUse } from './pluginStore';
import { assembles } from '../../../mcp/src/calculator';
import { openProject } from './contextStore';
import { RizinSession } from './rizinSession';
import { reasonOf } from './scripts';
import type { RizinModule } from './RizinLoader';
import { setKeptMarks } from './keptMarks';
import { ListSender } from './longLists';
import type { Aside, AsideResult, StartTabTools, TabTools, ToolScript } from './toolHost';
import type {
  LoadedBytes,
  LoadedRuntime,
  RizinInbound,
  RizinLoadPhase,
  RizinRequest,
  ToolRequest,
  RizinResponse,
  RizinResult,
  RizinWorkerEvent,
} from './rizinProtocol';

// another rzwasi build, such as one with jsdec.
const WASM_BASE_URL =
  (import.meta.env.VITE_WASM_BASE_URL as string | undefined)?.replace(/\/+$/, '') ||
  'https://indalok.github.io/rzwasi';

const FLUSH_THRESHOLD = 65536;

// compiled with page types.
interface WorkerScope {
  Module?: unknown;
  postMessage: (message: unknown) => void;
  addEventListener: (type: 'message', listener: (event: { data: RizinInbound; origin: string }) => void) => void;
  importScripts?: (...urls: string[]) => void;
  startTabTools?: StartTabTools;
}

const ctx = self as unknown as WorkerScope;

const lists = new ListSender();

function post(whole: RizinResponse | RizinWorkerEvent): void {
  const trace = session?.trace.take();
  const { parts, message } = lists.cut(whole);
  for (const part of parts) ctx.postMessage(part);
  ctx.postMessage(trace ? { ...message, trace } : message);
}

function emit(event: RizinWorkerEvent): void {
  post(event);
}

function notifyProgress(phase: RizinLoadPhase, loaded?: LoadedBytes): void {
  emit({ event: 'progress', phase, loaded });
}

let failed = false;
function notifyFailure(message: string, code?: ErrorCode): void {
  failed = true;
  emit({ event: 'progress', phase: 'error', message, code, command: session?.command });
}

let runtimeManifest: RuntimeManifest | undefined;
let engineData: EngineData | undefined;
let session: RizinSession | null = null;
const searches = new Set<number>();
const calls = new Map<number, AbortController>();
const asides = new Map<number, { resolve: (result: AsideResult) => void; reject: (error: Error) => void }>();
let running = 0;
let told = 0;
let stopFlag: Int32Array | null = null;
let rpcChain: Promise<void> = Promise.resolve();

// true if a stop arrived before it began.
const begin = (id: number) => stopFlag !== null && Atomics.exchange(stopFlag, id % stopFlag.length, -id) === id;

// handlers are read on each flush, as the session sets them later.
function createModuleConfig(): Record<string, unknown> {
  const stdoutDecoder = new TextDecoder();
  const stdoutBuffer: number[] = [];
  const stderrDecoder = new TextDecoder();
  const stderrBuffer: number[] = [];

  const flushStdout = () => {
    if (stdoutBuffer.length === 0) return;
    const text = stdoutDecoder.decode(Uint8Array.from(stdoutBuffer), { stream: stdoutBuffer.length >= FLUSH_THRESHOLD });
    stdoutBuffer.length = 0;
    (ctx.Module as RizinModule | undefined)?._printHandler?.(text);
  };

  const flushStderr = () => {
    if (stderrBuffer.length === 0) return;
    const text = stderrDecoder.decode(Uint8Array.from(stderrBuffer), { stream: stderrBuffer.length >= FLUSH_THRESHOLD });
    stderrBuffer.length = 0;
    (ctx.Module as RizinModule | undefined)?._printErrHandler?.(text);
  };

  return {
    noInitialRun: true,
    preRun: [
      () => {
        const mod = ctx.Module as RizinModule | undefined;
        mod?.FS?.init(
          () => null,
          (code: number) => {
            if (code === 10) flushStdout();
            else {
              stdoutBuffer.push(code);
              if (stdoutBuffer.length >= FLUSH_THRESHOLD) flushStdout();
            }
          },
          (code: number) => {
            if (code === 10) flushStderr();
            else {
              stderrBuffer.push(code);
              if (stderrBuffer.length >= FLUSH_THRESHOLD) flushStderr();
            }
          }
        );
      },
    ],
    print: (text: string) => {
      (ctx.Module as RizinModule | undefined)?._printHandler?.(text);
    },
    printErr: (text: string) => {
      (ctx.Module as RizinModule | undefined)?._printErrHandler?.(text);
    },
    readLater: (digest: string, name: string) => {
      try {
        const bytes = engineData!.read(digest);
        session?.laterRead(name);
        return bytes;
      } catch (error) {
        session?.laterMissing(name, error);
        throw error;
      }
    },
    onRuntimeInitialized: () => {
      try {
        if (runtimeManifest) checkSessionExports(ctx.Module as Record<string, unknown>, runtimeManifest);
        const mod = ctx.Module as RizinModule;
        guardCalls(mod, error => {
          const plugin = stoppedBy(mod.ownPlugins);
          const { message } = plugin ? stoppedPlugin(plugin) : session?.addsDebugFile ? debugProblem(error) as Error : error;
          notifyFailure(message, codeOf(error));
        });
        session = new RizinSession(ctx.Module as RizinModule, emit);
        session.stop = {
          requested: () => stopFlag !== null && Atomics.load(stopFlag, running % stopFlag.length) === running,
          clear: () => { begin(running); },
        };
        session.engineData = engineData;
        session.reading = (done, total, engine) => {
          const now = performance.now();
          if (total && now - told < 250) return;
          told = now;
          emit({ event: 'reading', done, total, engine });
        };
      } catch (error) {
        notifyFailure(String(error));
        return;
      }
      notifyProgress('ready');
      emit({ event: 'ready' });
    },
    onAbort: (msg: string) => {
      notifyFailure(`Rizin module aborted: ${msg}`);
    },
  };
}

// a plugin on trial is not in settings yet.
const stoppedPlugin = (name: string) => new Error(`The plugin ${name} stopped the engine while it was loaded.`
  + (name === session?.checking ? '' : ' Switch it off in the settings under Report and plugins, then open the file again.'));

const inWords = (error: string) => /out of memory|allocate/i.test(error)
  ? 'There is too little memory for it. Close other files and tabs, then try again.' : error;

function init(runtime?: LoadedRuntime): void {
  if (ctx.Module) return;
  notifyProgress('initializing');
  ctx.Module = createModuleConfig();
  // read while the engine downloads.
  const plugins = pluginsInUse().then(files => ({ files }), error => ({ files: [], problem: reasonOf(error) }));
  void (runtime ? startRuntime(runtime, plugins) : loadRuntime(plugins))
    .then(() => { if (!session && !failed) notifyProgress('processing'); })
    .catch((error) => {
      notifyFailure(`Rizin could not be loaded. ${inWords(error instanceof Error ? error.message : String(error))}`);
    });
}

// progress messages also restart the page's timeout.
function downloadProgress() {
  let received = 0;
  let announced = performance.now();
  return (bytes: number, total?: number) => {
    received += bytes;
    if (performance.now() - announced < 250) return;
    announced = performance.now();
    notifyProgress('downloading', { received, total });
  };
}

const pin = import.meta.env.VITE_RIZIN_MANIFEST_SHA256;
const mirror = import.meta.env.VITE_WASM_MIRROR_URL;

// some safari workers bypass the service worker, so read the offline cache directly.
const cachedFetch: typeof fetch = async (url, init) =>
  (init?.cache ? undefined : await globalThis.caches?.match(url).catch(() => undefined)) ?? fetch(url, init);

const storedFetch: typeof fetch = async (url, init) => {
  const stored = init?.cache ? undefined : await caches.match(url);
  if (!stored) throw new Error('The offline copy has no engine that can be used.');
  return stored;
};

type Plugins = Promise<RizinModule['plugins']>;

const scriptOf = (glue: ArrayBuffer) => new Blob([glue], { type: 'text/javascript' });

async function checkedRuntime(request: typeof fetch): Promise<LoadedRuntime> {
  const compiled = new WeakMap<ArrayBuffer, Promise<WebAssembly.Module>>();
  const { manifest, glue, wasm } = await verifiedRuntime(mirror ? [WASM_BASE_URL, mirror] : WASM_BASE_URL, pin!, request, downloadProgress(), bytes => {
    const module = WebAssembly.compile(bytes);
    // the digest check reports damaged bytes.
    module.catch(() => undefined);
    compiled.set(bytes, module);
  });
  const runtime = { manifest, script: scriptOf(glue), module: await compiled.get(wasm)! };
  emit({ event: 'runtime', runtime });
  return runtime;
}

async function loadRuntime(plugins: Plugins): Promise<void> {
  notifyProgress('downloading');
  if (pin) return startRuntime(await checkedRuntime(cachedFetch), plugins);
  const received = downloadProgress();
  const [glue, wasm] = await Promise.all(['rizin.js', 'rizin.wasm']
    .map(name => download(`${WASM_BASE_URL}/${name}`, fetch, received)));
  return startRuntime({ script: scriptOf(glue), module: await WebAssembly.compile(wasm) }, plugins);
}

// the build makes a classic worker, which has importScripts. the dev server makes a module worker, where the script runs in global scope and
// an empty importScripts tells emscripten that it is a worker.
function runGlue(script: Blob): Promise<void> {
  const classic = import.meta.env.PROD && !!ctx.importScripts;
  if (!classic) ctx.importScripts = () => {};
  return runScript(script, `${WASM_BASE_URL}/rizin.js`, classic);
}

async function runScript(script: Blob, path: string, classic = true): Promise<void> {
  if (classic) {
    const url = URL.createObjectURL(script);
    try {
      return ctx.importScripts!(url);
    } catch (error) {
      // a site's csp may refuse blob scripts, unlike errors in the script.
      if (!(error instanceof DOMException)) throw error;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const text = await script.text();
  try {
    (0, eval)(text);
  } catch (error) {
    // this last fallback refetches, so only from the app's server.
    const file = new URL(path, location.href);
    if (!(error instanceof EvalError) || file.origin !== location.origin) throw error;
    ctx.importScripts!(file.href);
  }
}

async function startRuntime({ script, module, manifest }: Omit<LoadedRuntime, 'manifest'> & Partial<LoadedRuntime>, plugins: Plugins): Promise<void> {
  const mod = ctx.Module as RizinModule & Record<string, unknown>;
  mod.instantiateWasm = (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => {
    WebAssembly.instantiate(module, imports).then(instance => done(instance, module))
      .catch(error => notifyFailure('Could not start Rizin. ' + inWords(String(error))));
    return {};
  };
  if (manifest) {
    runtimeManifest = mod.manifest = manifest;
    mod.profile = { version: manifest.version, variant: manifest.variant, sessionAbi: manifest.sessionAbi?.version, build: pin! };
    mod.runtimeKey = runtimeKey(manifest);
    mod.hasHeaderImport = hasPatch(manifest, 'header-status');
    mod.databases = manifest.databases;
  }
  // shared by a site's engines. custom packages carry their own.
  engineData = new EngineData((pin ? [WASM_BASE_URL, ...mirror ? [mirror] : []].map(place => place.replace(/[^/]+$/, laterFolder)) : [`${WASM_BASE_URL}/${laterFolder}`]),
    manifest?.later);
  mod.plugins = await plugins;
  return runGlue(script);
}

// a separate script, as most tabs never use tools.
let tools: TabTools | undefined;
async function loadTools(active: RizinSession, { path, file }: ToolScript): Promise<TabTools> {
  if (tools) return tools;
  try {
    if (file) await runScript(file, path);
    else await import(/* @vite-ignore */ path);
  } catch (error) {
    throw new Error(`Could not start the tools for this tab. Reload the page and try again. ${error}`);
  }
  return tools = ctx.startTabTools!(active.toolHost, { aside, canStop: stopFlag !== null });
}

// asides are opened by the page, as older browsers cannot nest workers.
let lastAside = 0;
function aside(ask: Aside, signal?: AbortSignal): Promise<AsideResult> {
  const id = ++lastAside;
  return new Promise<AsideResult>((resolve, reject) => {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', () => reject(new Error('Stopped.')), { once: true });
    asides.set(id, { resolve, reject });
    emit({ event: 'aside', asked: id, request: running, ask });
  }).finally(() => asides.delete(id));
}

const isTool = (request: RizinRequest): request is ToolRequest => request.method === 'callTool' || request.method === 'readTool' || request.method === 'changeTool';

async function callTool(active: RizinSession, request: ToolRequest) {
  const { id, name, args, script } = request;
  const table = await loadTools(active, script);
  const extra = { requestId: id, signal: calls.get(id)!.signal };
  if (request.method !== 'changeTool') return table.call(name, args, extra);
  if (request.dry) return table.change(name, args, { ...extra, dry: true });
  return active.forQuestion(request.question, () => table.change(name, args, extra));
}

async function dispatch(active: RizinSession, request: RizinRequest): Promise<RizinResult> {
  switch (request.method) {
    case 'open':
      await active.open(request.file, request.config, request.restoreProjectData);
      return {
        analysis: active.snapshotAnalysis(),
        commandCatalog: active.getCommandCatalog(),
      };
    case 'describeTarget':
      return active.describeTarget(request.question);
    case 'proposeTargets':
      return { proposals: active.proposeTargets() };
    case 'checkPlugin':
      return { reason: active.checkPlugin({ name: request.name, data: request.data }) };
    case 'listProcessors':
      return { processors: await active.listProcessors() };
    case 'describeProcessor':
      return active.describeProcessor(request.arch);
    case 'flags':
      return active.flags(request.space, request.change);
    case 'readRecords':
      return active.readRecords(request.table);
    case 'settings':
      return active.settings();
    case 'editSetting':
      return active.editSetting(request.name, request.value);
    case 'editAnnotation':
      return active.editAnnotation(request.edit);
    case 'executeCommand':
      return active.executeCommandDetailed(request.command, request.maxOutputBytes, request.typed ?? false);
    case 'seek':
      active.seek(request.address);
      return {};
    case 'reloadReport':
      return active.reloadReport(request.name, request.scan);
    case 'searchRecords':
    case 'searchMapped':
    case 'searchFileBytes': {
      const cancelled = () => !searches.has(request.id);
      if (cancelled()) throw new Error('Search cancelled');
      try {
        if (request.method === 'searchRecords') return await active.searchRecords(request.search, cancelled);
        if (request.method === 'searchMapped') return await active.searchMapped(request.search, cancelled);
        let told = performance.now();
        return await active.searchFileBytes(request.needle, request.caseInsensitive, request.options, cancelled, done => {
          if (performance.now() - told < 100) return;
          told = performance.now();
          emit({ event: 'searched', request: request.id, done });
        });
      } finally { searches.delete(request.id); }
    }
    case 'analysisSnapshot':
      return await active.analysisSnapshot(request.functions);
    case 'exportedProject':
      return active.exportedProject();
    case 'findings':
      return { rows: active.findings(request.bookmarks) };
    case 'describeInstruction':
      return { info: active.describeInstruction(request.address) };
    case 'evaluate':
      return { result: active.evaluate(request.start) };
    case 'describeFunction':
      return { info: active.describeFunction(request.address) };
    case 'describeAddress':
      return { info: active.describeAddress(request.address) };
    case 'readComment':
      return { text: active.readComment(request.address) };
    case 'describeDecodeOverrides':
      return { info: active.describeDecodeOverrides(request.address) };
    case 'editInstruction':
      return { result: await active.editInstruction(request.address, request.edit) };
    case 'editFunction':
      return { result: await active.editFunction(request.address, request.edit) };
    case 'inspectType':
      return { info: active.inspectType(request.category, request.name, request.address) };
    case 'editType':
      return { result: await active.editType(request.edit) };
    case 'editTypedAddress':
      return { result: await active.editTypedAddress(request.address, request.edit) };
    case 'getFunctionDetails':
      return { detail: await active.getFunctionDetails(request.address, request.linear, request.graph) };
    case 'getAutocomplete':
      return { result: active.getAutocomplete(request.input, request.cursorPos, request.maxResults) };
    case 'readMemory':
      return { bytes: active.readMemory(request.address, request.size) };
    case 'getXrefs':
      return { xrefs: active.getXrefs(request.address, request.scope) };
    case 'getCallGraph':
      return { graph: active.getCallGraph(request.address, request.mode, request.expanded) };
    case 'getDecompilation':
      return active.getDecompilation(request.address, request.engine);
    case 'exportProject':
      if (request.format === 'raw' || request.format === 'raw-0.9') {
        const { rzdb: data, lost, ...inRizin } = await active.exportForRizin(request.format === 'raw' ? undefined : '0.9', request.fromText);
        return { data, lost, inRizin };
      }
      return request.format === 'legacy' ? active.exportEarlier() : { data: await active.exportProject(request.format, request.attached, request.fileHash) };
    case 'projectFiles':
      return { files: await active.projectFiles(request.change) };
    case 'fileMaps':
      return { maps: await active.fileMaps(request.change) };
    case 'ownWork':
      return active.ownWork(request.bookmarks);
    case 'projectFile':
      return { data: await active.projectFile(request.hash) };
    case 'exportForAnalysis':
      return { data: await active.exportForAnalysis(), runtimeKey: active.runtimeKey };
    case 'importProject':
    case 'takeAnalysis':
      if (request.method === 'takeAnalysis') await active.takeAnalysis(request.data, request.depth, request.wanted);
      else await active.importProject(request.data, request.revisionId);
      return {
        analysis: active.snapshotAnalysis(),
        commandCatalog: active.getCommandCatalog(),
      };
    case 'setWriteMode':
      return { writeMode: active.setWriteMode(request.enable) };
    case 'mappedPage':
      return active.mappedPage(request.address);
    case 'readFileSlice':
      return request.compared ? active.readCompared(request.offset, request.length) : { bytes: active.readFileSlice(request.offset, request.length) };
    case 'compareRevision':
      return active.compareRevision(request.comparison);
    case 'resizeFile':
      active.resizeFile(request.size, request.fill);
      await active.refreshResizedImage();
      return { size: active.snapshot().imageSize };
    case 'spliceFile': {
      const before = active.snapshot().imageSize;
      active.spliceFile(request.offset, request.removed, request.size, request.pattern);
      if (active.snapshot().imageSize !== before) await active.refreshResizedImage();
      return {};
    }
    case 'dataMarks':
      return { marks: active.dataMarks() };
    case 'replayEdit': {
      const before = active.snapshot().imageSize;
      const offset = active.replayEdit(request.direction);
      if (before !== active.snapshot().imageSize) await active.refreshResizedImage();
      return { offset };
    }
    case 'resetImage': {
      const before = active.snapshot().imageSize;
      active.resetImage();
      if (before !== active.snapshot().imageSize) await active.refreshResizedImage();
      return {};
    }
    case 'patchFile':
      return active.patchFile(request.offset, request.hex);
    case 'exportBinary':
      return await active.exportBinary(request.text, request.part);
    case 'exportRange':
      return { data: await active.exportRange(request.offset, request.length) };
    case 'applySignatures':
      return { receipt: await active.applySignatures(request.path) };
    case 'searchRules':
      return { receipt: await active.searchRules(request.path) };
    case 'loadRegisters':
      return { receipt: await active.loadRegisters(request.path) };
    case 'formatSources':
      return await active.formatSources();
    case 'readFormats':
      return { formats: active.readFormats(request.own, request.query, request.maps) };
    case 'calculate':
      return { found: active.calculate(request.text, request.expression, request.address) };
    case 'hashFile':
      return active.hashFile(request.name);
    case 'checksums':
      return active.checksums(request.range, request.algorithms);
    case 'copyProject':
      return await active.copyProject();
    case 'matchDebugFile':
      return active.matchDebugFile(request.data);
    case 'debugNote':
      return { note: active.debugNote() };
    case 'debugQuery':
      return { query: active.debugQuery() };
    case 'runScript':
      return active.runScriptAndRefresh(request.source, request.language);
    case 'scriptCall':
      return { value: await active.scriptCall(request.name, request.args) };
    case 'undoScript':
      await active.undoScript();
      return {};
    case 'startAnalysis':
      return { job: await active.startAnalysisJob(request.plan) };
    case 'cancelAnalysis':
      return { job: active.cancelAnalysisJob(request.jobId) };
    case 'listFunctions':
      return active.listFunctions({ offset: request.offset, limit: request.limit, query: request.query });
    case 'listStrings':
      return active.listStrings({ offset: request.offset, limit: request.limit, contains: request.contains });
    case 'functionBriefing':
      return { briefing: await active.functionBriefing(request.address) };
    case 'forkLive':
      return { context: await active.forkLive(request.name) };
    case 'flush':
      return { ok: await active.flush() };
    case 'checkpoint':
      return { ok: await active.checkpoint() };
    case 'listTools':
      return { tools: (await loadTools(active, request.script)).list };
    case 'readTool':
    case 'callTool':
    case 'changeTool':
      return callTool(active, request);
    case 'close':
      await active.close();
      return {};
  }
}

// these may never end, and a started save would lock storage for every tab.
const long = new Set<RizinRequest['method']>(['startAnalysis', 'executeCommand', 'runScript', 'readTool', 'callTool', 'changeTool']);

// cancel only sets a flag. queued behind the analysis it would deadlock.
const outOfTurn = (request: RizinRequest) => request.method === 'cancelAnalysis' || isTool(request) && request.atOnce;

// scripts and tools run commands back to back.
function commandsOf(request: RizinRequest) {
  if (request.method === 'getDecompilation') return (request.engine && request.engine !== 'auto' ? request.engine : 'pdg') + ' @ ' + requireAddress(request.address);
  if (request.method === 'functionBriefing') return 'pdg';
  if (request.method === 'calculate') return assembles(request.text.trim()) ? 'pa' : undefined;
  // scripts and tools name a decompiler only when they want another.
  if (request.method === 'runScript') return request.source + (/\b(?:decompile|functionBriefing)\(/.test(request.source) ? '\npdg' : '');
  if (request.method === 'scriptCall') return request.args.join('\n');
  if (request.method === 'callTool' || request.method === 'changeTool') return Object.values(request.args).flat().join('\n') + (request.name === 'analysis_start' ? '\naaa' : ['decompile', 'function_briefing'].includes(request.name) && !('selected' in request.args) ? '\npdg' : '');
  return undefined;
}

async function handleRequest(request: RizinRequest): Promise<void> {
  if (!session) {
    post({ id: request.id, ok: false, error: 'The engine is not ready' });
    return;
  }

  if (!outOfTurn(request)) {
    if (long.has(request.method)) await session.settledSaves();
    running = request.id;
    told = performance.now();
    if (begin(running)) {
      post({ id: running, ok: false, error: 'Stopped before it started.' });
      return;
    }
  }
  try {
    const commands = commandsOf(request);
    if (commands) await session.loadLater(commands);
    const result = await dispatch(session, request);
    post({ id: request.id, ok: true, result, state: session.snapshot() });
  } catch (error) {
    const message = reasonOf(error);
    post({
      id: request.id,
      ok: false,
      error: message,
      errorInfo: { code: codeOf(error), message },
    });
  } finally {
    calls.delete(request.id);
    if (!outOfTurn(request)) {
      session.tellUnread();
      await engineData?.release();
    }
  }
}

endWhenAsked();
ctx.addEventListener('message', event => {
  // messages from the creating page have an empty origin.
  if (event.origin && event.origin !== self.location.origin) return;
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  if ('control' in message) {
    if (message.control === 'init' && message.stored) checkedRuntime(storedFetch).catch(error => notifyFailure(reasonOf(error)));
    else if (message.control === 'init') init(message.runtime);
    else if (message.control === 'stopFlag') stopFlag = message.flag;
    else if (message.control === 'marks') {
      setKeptMarks(message.id, message.kept);
      // cache what was saved, in case the project is removed.
      if (session) void openProject(message.id).catch(() => undefined);
    }
    else if (message.control === 'stop') {
      if (message.id === running) session?.endWait();
      calls.get(message.id)?.abort();
    } else if (message.control === 'aside') {
      const asked = asides.get(message.id);
      if ('error' in message) asked?.reject(Object.assign(new Error(message.error), { code: message.code }));
      else asked?.resolve(message.result);
    } else {
      searches.delete(message.id);
      calls.get(message.id)?.abort();
    }
    return;
  }
  if (isTool(message)) calls.set(message.id, new AbortController());
  if (['searchFileBytes', 'searchRecords', 'searchMapped'].includes(message.method)) searches.add(message.id);
  if (outOfTurn(message)) void handleRequest(message);
  else rpcChain = rpcChain.then(() => handleRequest(message)).catch(() => undefined);
});

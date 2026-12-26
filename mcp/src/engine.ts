import { engineFolder } from './engineFolder.js';
import { ToolError } from './toolError.js';
import { commandBridge, commandEffect, guardCalls, requireComplete, withReason, type CheckedCommand, type CommandReport } from './command.js';
import { emptyRecord, hasWork, readRecord, writeRecord } from './analysisRecord.js';
import { mendSignatures } from './earlierProject.js';
import { stageFile, withFiles, type StagedFile } from './attachedFiles.js';
import { pdbPath } from './debugMatch.js';
import { CommandFiles } from './commandFiles.js';
import { knownMaps, mapChanges, restoreMaps, type MapChanges, type OpenMap } from './fileMaps.js';
import { openedBase, readBase, saveAtBase } from './loadBase.js';
import { programPath } from './names.js';
import type { ProjectFile } from './projectFiles.js';
import { reportBytes } from './records.js';
import { refusal, stoppedBy, type PluginAnswers } from './ownPlugins.js';
import { projectBase } from './revision.js';
import { settingValues, textListing } from './settings.js';
import { runtimeKey } from './stages.js';
import { checkTypeDatabases } from './typeWorkspace.js';
import { dropChangedVariables } from './typedAddress.js';
import { createHash, randomUUID } from 'node:crypto';
import { engineFacts, type DataFile } from './referenceData.js';
import { inventoryFile, inventoryText, parseInventory, type RuntimeInventory } from './runtimeInventory.js';
import { checkAsset, checkSessionExports, hasPatch, laterFolder, parseManifest, type RuntimeFile } from './runtimeManifest.js';
import { EngineFile, type EngineFiles } from './engineFile.js';
import type { Progress } from './fileSearch.js';
import type { FileBytes } from './fileBytes.js';
import { configureTarget, rawBridge, type MapRaw, validateTarget, type RawTarget, type OpenRaw, type OpenWith } from './target.js';
import { openStarted, type OpenedWith } from './startOptions.js';
import { parseNativeJson } from './nativeJson.js';
import fs from 'node:fs';
import path from 'node:path';
import { compileFunction } from 'node:vm';

export interface NativeApi {
  mapRaw?: MapRaw;
  openRaw?: OpenRaw;
  openWith?: OpenWith;
  createSession: () => number;
  closeSession: (id: number) => number;
  openFile: (id: number, filePath: string, writeMode: number, ioCache: number) => number;
  setWriteMode: (id: number, enable: number) => number;
  commitChanges: (id: number) => number;
  command: CheckedCommand;
  query: CheckedCommand;
  saveProject: (id: number, projectPath: string, compress: number) => number;
  loadProject: (id: number, projectPath: string, loadBinIo: number) => number;
  applyProject?: (id: number, projectPath: string) => number;
  getLastError: (id: number) => string;
  catalog?: (id: number) => string;
}

interface EmscriptenModule {
  FS: EngineFiles & {
    writeFile: (path: string, data: Uint8Array | string) => void;
    readFile: (path: string, opts?: { encoding?: string }) => Uint8Array | string;
    mkdir: (path: string) => void;
    unlink: (path: string) => void;
    rmdir: (path: string) => void;
    readdir: (path: string) => string[];
    stat: (path: string) => { mode: number; mtime: Date | number };
    utime: (path: string, atime: number, mtime: number) => void;
    chdir: (path: string) => void;
    chmod: (path: string, mode: number) => void;
  };
  cwrap: (name: string, returnType: string, argTypes: string[]) => (...args: unknown[]) => unknown;
  onRuntimeInitialized?: () => void;
  locateFile?: (path: string) => string;
  noInitialRun?: boolean;
  calledRun?: boolean;
  // asked while a command runs. true ends it like ctrl-c.
  breakRequested?: () => boolean;
  messages?: string[];
  // the files of the plugins that it has loaded.
  linkedPlugins?: string[];
  ownPlugins?: PluginAnswers;
}

// the glue binds the console when it loads. stdout belongs to the protocol.
function loadGlue(load: () => EmscriptenModule) {
  const { log, error } = console;
  const messages: string[] = [];
  console.log = console.error = (...parts: unknown[]) => { messages.push(parts.join(' ')); };
  try {
    const live = load();
    live.messages ??= messages;
    return live;
  } finally {
    Object.assign(console, { log, error });
  }
}

// the engine works on files of others, so its glue gets nothing that starts a program, opens a file of the disk or a connection. its input is empty.
const given: Record<string, unknown> = { path, fs: { readSync: () => 0 } };
function requireGiven(name: string) {
  if (!Object.hasOwn(given, name)) throw new Error('the engine may not use ' + name);
  return given[name];
}

// the engine asks for a signature file when it opens it. what is not the file of the manifest does not reach it.
function readLater(dir: string, digest: string) {
  const file = [dir, path.dirname(dir)].map(folder => path.join(folder, laterFolder, digest)).find(place => fs.existsSync(place));
  if (!file) throw new Error('it is not beside the engine. Install the engine again.');
  const bytes = fs.readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error(`${file} is damaged. Install the engine again.`);
  return bytes;
}

// the glue reads its settings from a variable Module, if there is one.
function runGlue(source: string, file: string, code: WebAssembly.Module) {
  const settings = {
    // the engine shows it in its environment.
    thisProgram: './this.program',
    readLater: (digest: string) => readLater(path.dirname(file), digest),
    instantiateWasm(imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, code: WebAssembly.Module) => void) {
      void WebAssembly.instantiate(code, imports).then(instance => receive(instance, code));
      return {};
    },
  };
  const module = { exports: {} };
  const run = compileFunction(source, ['exports', 'require', 'module', '__filename', '__dirname', 'Module'], { filename: file });
  run(module.exports, requireGiven, module, file, path.dirname(file), settings);
  return module.exports as EmscriptenModule;
}

// an engine that cannot start rejects a promise that only the glue holds.
async function started(live: EmscriptenModule) {
  let failed!: (reason: unknown) => void;
  let timer: NodeJS.Timeout | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      failed = reject;
      process.on('unhandledRejection', failed);
      timer = setTimeout(() => reject(new Error('no answer for 60 seconds')), 60_000);
      const previous = live.onRuntimeInitialized;
      live.onRuntimeInitialized = () => {
        previous?.();
        resolve();
      };
    });
  } finally {
    clearTimeout(timer);
    process.off('unhandledRejection', failed);
  }
}

export interface OpenOptions {
  rzdb?: Uint8Array | null;
  target?: RawTarget;
  // for a file without a saved project. a project names its own base.
  loadBase?: string;
  options?: OpenedWith;
  // of the original file. it becomes part of the path that a project remembers.
  hash?: string;
  ending?: string;
  // read by rizin together with the program.
  debugFile?: StagedFile;
  // of the project. a tab has its debug file already.
  files?: ProjectFile[];
}

export interface EngineProfile extends Partial<ReturnType<typeof engineFacts>> {
  installed: boolean;
  loaded: boolean;
  pinned: boolean;
  build?: string;
  inventoryConfigured?: boolean;
  inventory?: RuntimeInventory;
  ownPlugins?: { name: string; loaded: boolean; reason?: string }[];
}

export function distribution(dir: string, pin?: string) {
  const manifestPath = path.resolve(dir, 'manifest.json');
  if (!pin && !fs.existsSync(manifestPath)) return undefined;
  const raw = fs.readFileSync(manifestPath);
  const build = createHash('sha256').update(raw).digest('hex');
  if (pin && build !== pin) throw new ToolError('runtime-mismatch', 'Runtime manifest mismatch.');
  const manifest = parseManifest(raw.toString('utf8'));
  return { build, manifest, pinned: Boolean(pin) };
}

const longLists = ['aflj', 'axlj', 'izzj'];
const longestKept = 32 << 20;
// what the tools run between two reads of these lists, and what cannot change them.
const besideLists = /^(?:\/Oj \d+|af[bx]j|CC\.|Cs?\.j|tf '[^'`\\]+'|e asm\.(?:pseudo|offset|bytes|lines|xrefs)=(?:true|false))$/;

function keepsLists(command: string) {
  const read = command.replace(/ @(?:@@?=)? [\w ]+$/, '');
  return besideLists.test(read) || commandEffect(read) === 'none';
}

// the report of the comparison with native rizin, of a run of its own or of the package.
export function inventoryPath() {
  const { RZWEB_INVENTORY: own } = process.env;
  const { dir } = own ? {} : engineFolder();
  const packed = dir && path.join(dir, inventoryFile);
  return own || (packed && fs.existsSync(packed) ? packed : undefined);
}

export class WasmEngine {
  runtimeKey?: string;
  private loaded?: ReturnType<typeof distribution>;

  // files of the person that each session loads. refused is told once why one was not.
  constructor(readonly plugins: readonly string[] = [], private readonly refused: (name: string, reason: string) => void = () => {}) {}

  profile(withInventory = false): EngineProfile {
    const { dir, pin } = engineFolder();
    const runtime = this.module ? this.loaded : dir ? distribution(dir, pin) : undefined;
    const own = this.plugins.length ? { ownPlugins: this.ownPlugins() } : {};
    if (!runtime) return { installed: Boolean(dir), loaded: Boolean(this.module), pinned: false, ...own };
    const { manifest, build, pinned } = runtime;
    const filename = inventoryPath();
    const inventory = withInventory && filename
      ? parseInventory(inventoryText(fs.readFileSync(filename)), manifest, build)
      : undefined;
    return {
      installed: true, loaded: Boolean(this.module), pinned, build,
      ...engineFacts(manifest),
      inventoryConfigured: Boolean(filename), inventory, ...own,
    };
  }

  // the answers of the engine stay when a plugin ended it.
  private answers?: PluginAnswers | null;

  private ownPlugins() {
    return this.plugins.map(file => {
      const name = path.basename(file);
      const reason = this.answers === undefined ? 'The engine loads it with the first file that is opened.' : refusal(name, this.answers ?? undefined);
      return { name, loaded: !reason, ...reason && { reason } };
    });
  }

  private module: EmscriptenModule | null = null;
  // the compiled code of the engine with this manifest. a thread that gets it need not read, check and compile it again.
  shared?: { build: string; code: WebAssembly.Module };
  private api: NativeApi | null = null;
  private sessionId: number | null = null;
  private liveContextId: string | null = null;
  private hasApply = false;
  private keepsBytes = false;
  private file: EngineFile | null = null;
  private filePath = '';
  private projectPath = '';
  commandFiles?: CommandFiles;
  // how many plugins the engine had linked when the project started.
  private linked?: number;
  private debugFile: StagedFile | undefined;
  private target?: RawTarget;
  ownBase?: string;
  private openedSettings = new Map<string, string>();
  // the base when it is not the file's own one.
  loadBase?: string;
  record = emptyRecord();
  // reports of the whole program that many calls read again, as long as nothing changes it.
  private readonly lists = new Map<string, CommandReport & { log: string }>();
  // what a tool that only reads switches is back as it was at the end of its call.
  onlyReads = false;
  private lastSave?: { project: Uint8Array; record: string; used: boolean };
  private openedMaps?: OpenMap[];
  // where ranges of another file are mapped. no project keeps them.
  lostMaps: string[] = [];
  // true while the client that asked for the running command no longer wants it.
  stopRequested: () => boolean = () => false;
  // is told how far a command has read a large file.
  reading: Progress = () => {};
  // much larger reports run the engine out of memory.
  reportLimit = 128 * 1024 * 1024;

  get hasApplyProject(): boolean {
    return this.hasApply;
  }

  get currentContextId(): string | null {
    return this.liveContextId;
  }

  async ensureModule(): Promise<void> {
    if (this.module && this.api) return;
    const { dir, pin } = engineFolder();
    if (!dir) {
      throw new ToolError('no-runtime', 'Run npm run engine, or set RZWEB_WASM_DIR to a folder that contains rizin.js and rizin.wasm.');
    }
    const jsPath = path.resolve(dir, 'rizin.js');
    if (!fs.existsSync(jsPath)) {
      throw new ToolError('no-runtime', `rizin.js not found in ${dir}`);
    }

    const identity = distribution(dir, pin);
    const manifest = identity?.manifest;
    // what runs are the bytes that were checked, so each file is read once.
    const read = (file: RuntimeFile) => {
      const bytes = fs.readFileSync(path.join(dir, file));
      const compiling = file === 'rizin.wasm' ? WebAssembly.compile(bytes) : undefined;
      compiling?.catch(() => {});
      if (manifest) {
        try {
          checkAsset(manifest, file, bytes.length, createHash('sha256').update(bytes).digest('hex'));
        } catch {
          throw new ToolError('runtime-mismatch', file + ' in ' + dir + ' is not the file that its manifest describes. Install the engine again.');
        }
      }
      return { bytes, compiling };
    };
    const { shared } = this;
    const glue = read('rizin.js').bytes.toString('utf8');
    let live: EmscriptenModule;
    let code: WebAssembly.Module;
    try {
      // compiled beside the check, which takes longer.
      code = shared && shared.build === identity?.build ? shared.code : await read('rizin.wasm').compiling!;
      live = loadGlue(() => runGlue(glue, jsPath, code));
      if (!live.calledRun) await started(live);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError('no-runtime', `The engine in ${dir} does not start (${error}). Install the engine again.`);
    }

    const exported = live as unknown as Record<string, unknown>;
    checkSessionExports(exported, manifest);
    guardCalls(live, () => {
      // the next open starts a new copy of the module.
      this.module = this.api = this.sessionId = this.liveContextId = null;
    });
    this.hasApply = typeof exported._rzweb_apply_project === 'function';
    this.keepsBytes = typeof exported._rzweb_abi_version === 'function';
    this.api = {
      createSession: live.cwrap('rzweb_create_session', 'number', []) as NativeApi['createSession'],
      closeSession: live.cwrap('rzweb_close_session', 'number', ['number']) as NativeApi['closeSession'],
      ...rawBridge(live),
      openFile: live.cwrap('rzweb_open_file', 'number', ['number', 'string', 'number', 'number']) as NativeApi['openFile'],
      setWriteMode: live.cwrap('rzweb_set_write_mode', 'number', ['number', 'number']) as NativeApi['setWriteMode'],
      commitChanges: live.cwrap('rzweb_commit_changes', 'number', ['number']) as NativeApi['commitChanges'],
      command: commandBridge(live, 'rzweb_cmd_checked', () => this.filePath),
      query: commandBridge(live, 'rzweb_query'),
      catalog: typeof exported._rzweb_get_command_catalog === 'function'
        ? live.cwrap('rzweb_get_command_catalog', 'string', ['number']) as NativeApi['catalog']
        : undefined,
      saveProject: live.cwrap('rzweb_save_project', 'number', ['number', 'string', 'number']) as NativeApi['saveProject'],
      loadProject: live.cwrap('rzweb_load_project', 'number', ['number', 'string', 'number']) as NativeApi['loadProject'],
      applyProject: this.hasApply
        ? (live.cwrap('rzweb_apply_project', 'number', ['number', 'string']) as NativeApi['applyProject'])
        : undefined,
      getLastError: live.cwrap('rzweb_get_last_error', 'string', ['number']) as NativeApi['getLastError'],
    };
    this.module = live;
    this.loaded = identity;
    this.shared = identity && { build: identity.build, code };
    this.runtimeKey = manifest && runtimeKey(manifest);
    this.commandFiles = new CommandFiles(live.FS, this.plugins.map(file => ({ name: path.basename(file), data: fs.readFileSync(file) })));
  }

  private createSession(api: NativeApi, live: EmscriptenModule) {
    try {
      return api.createSession();
    } catch (error) {
      const name = stoppedBy(live.ownPlugins);
      throw name ? new ToolError('no-runtime', `The plugin ${name} stopped the engine while it was loaded. Start the server without it.`) : error;
    } finally {
      const first = this.answers === undefined;
      this.answers = live.ownPlugins ?? null;
      if (first) for (const { name, reason } of this.ownPlugins()) if (reason) this.refused(name, reason);
    }
  }

  async openContext(contextId: string, bytes: FileBytes, { rzdb, target, loadBase, options, hash, ending, debugFile }: OpenOptions = {}): Promise<void> {
    this.close();
    await this.ensureModule();
    const api = this.api!;
    const mod = this.module!;
    const id = this.plugins.length ? this.createSession(api, mod) : api.createSession();
    if (!id) throw new Error(api.getLastError(0) || 'rzweb_create_session failed');
    this.sessionId = id;
    this.linked = mod.linkedPlugins?.length;
    this.target = target;
    this.filePath = programPath(contextId, hash, ending);
    this.projectPath = `/work/${contextId}.rzdb`;
    mod.breakRequested = () => this.stopRequested();
    // opening the file resets the core, and a project brings the settings of its session.
    const configure = () => this.cmd('e log.level=3;e scr.pager=;e scr.color=0');
    try {
      this.file = new EngineFile(mod.FS, this.filePath, bytes);
      this.file.reading = (at, size) => this.reading(at, size);
      if (debugFile) stageFile(mod.FS, this.debugFile = debugFile);
      if (options) this.openStarted(api, id, { target, loadBase: rzdb?.byteLength ? projectBase(rzdb) : loadBase, options }, bytes.size);
      else if (target) this.openTarget(api, id, target, bytes.size);
      else this.openFile(api, id, rzdb?.byteLength ? projectBase(rzdb) : loadBase, Boolean(rzdb?.byteLength));
      this.openedSettings = settingValues(this.read);
      this.openedMaps = knownMaps(this.read);
      configure();
      if (rzdb?.byteLength && hasWork(rzdb, this.saveRzdb())) {
        this.applyProject(rzdb);
        configure();
      } else {
        // a saved project brings its own types.
        checkTypeDatabases(command => this.cmd(command), this.loaded?.manifest.databases);
        if (rzdb?.byteLength) this.record = readRecord(rzdb);
        restoreMaps(this.read, this.openedMaps, this.record.maps);
      }
      this.liveContextId = contextId;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  // for the analysis. the other formats are read while the program opens.
  get pdb() {
    return this.debugFile && pdbPath(this.debugFile.identity);
  }

  showMaps(maps?: MapChanges) {
    restoreMaps(this.read, this.openedMaps, maps);
    this.record.maps = maps;
  }

  applyProject(rzdb: Uint8Array) {
    this.forget();
    const [api, id] = [this.api!, this.sessionId!];
    const record = readRecord(rzdb);
    const whole = mendSignatures(rzdb, () => this.saveRzdb());
    this.module!.FS.writeFile(this.projectPath, whole);
    dropChangedVariables(command => this.cmd(command), rzdb);
    const applied = api.applyProject ? api.applyProject(id, this.projectPath) : api.loadProject(id, this.projectPath, 1);
    if (!applied) throw new ToolError('damaged-project', api.getLastError(id) || 'Rizin could not load this project.');
    this.cmd(textListing);
    this.record = record;
    restoreMaps(this.read, this.openedMaps, record.maps);
  }

  private openTarget(api: NativeApi, id: number, target: RawTarget, size: number) {
    validateTarget(target, size);
    if (!api.openRaw) throw new ToolError('unsupported', 'This runtime does not support raw targets.');
    if (!api.openRaw(id, this.filePath, target.arch, target.bits, +target.bigEndian, target.base, 1)) {
      throw new ToolError('open-failed', api.getLastError(id) || 'Could not map raw input.');
    }
    configureTarget(this.read, id, target, api.mapRaw);
  }

  private openStarted(api: NativeApi, id: number, way: { target?: RawTarget; loadBase?: string; options: OpenedWith }, size: number) {
    const { openWith } = api;
    if (!openWith) throw new ToolError('unsupported', 'This runtime does not support start options.');
    if (way.target) validateTarget(way.target, size);
    Object.assign(this, openStarted({
      files: this.module!.FS, base: () => readBase(this.read),
      open: options => openWith(id, this.filePath, options, 0, 1) ? undefined : api.getLastError(id) || 'Rizin could not open this file.',
    }, way));
    if (way.target) configureTarget(this.read, id, way.target, api.mapRaw);
  }

  private openFile(api: NativeApi, id: number, wanted: string | undefined, saved: boolean) {
    if (!api.openFile(id, this.filePath, 0, 1)) throw new ToolError('open-failed', api.getLastError(id) || 'rzweb_open_file failed');
    this.ownBase = readBase(this.read);
    // a project names a base even when its file has none.
    if (!wanted || wanted === this.ownBase || (saved && !this.ownBase)) return;
    if (!this.ownBase || !api.openRaw?.(id, this.filePath, '', 0, 0, wanted, 1) || readBase(this.read) !== wanted) {
      throw new ToolError('open-failed', `This file cannot be loaded at base ${wanted}.`);
    }
    this.loadBase = wanted;
  }

  private read = (command: string) => this.cmd(command);

  importTypes(data: Uint8Array) {
    if (!this.module || !this.loaded || !hasPatch(this.loaded.manifest, 'header-status')) {
      throw new ToolError('unsupported', 'C header import requires a runtime that reports parser failures.');
    }
    const path = '/work/types-' + randomUUID() + '.h';
    this.module.FS.writeFile(path, data);
    try {
      this.cmd('to ' + path);
    } finally {
      this.module.FS.unlink(path);
    }
  }

  withFiles<Result>(files: readonly DataFile[], use: (folder: string) => Result): Result {
    if (!this.module) throw new Error('No live context.');
    return withFiles(this.module.FS, files, use);
  }

  cmd(command: string): string {
    return requireComplete(this.readReport(command));
  }

  readReport(command: string) {
    const known = this.lists.get(command);
    if (known) return known;
    const result = this.commandResult(command, 'query', reportBytes(command, this.reportLimit));
    // a stopped command has read only a part.
    if (result.interrupted) throw new Error('Stopped.');
    const report = withReason(result);
    if (longLists.includes(command) && !report.error && report.outputBytes <= longestKept) this.lists.set(command, report);
    return report;
  }

  commandResult(command: string, call: 'command' | 'query' = 'command', limit = 16 * 1024 * 1024) {
    if (this.sessionId == null || !this.api) throw new Error('No live context. Call context_create or open a context first.');
    if (call === 'command' || commandEffect(command) !== 'none') {
      if (call === 'command' || !keepsLists(command)) this.lists.clear();
      if (call === 'command' || !this.onlyReads) this.lastSave = undefined;
    }
    if (this.lastSave) this.lastSave.used = true;
    const messages = this.module?.messages ?? [];
    messages.length = 0;
    const report = this.api[call](this.sessionId, command, limit);
    this.file?.checkReads();
    return { ...report, log: messages.splice(0).join('\n').slice(0, 65536), interrupted: this.stopRequested() };
  }

  // the command may change the bytes of the open file. returns them if it did.
  editFile(command: string, before: FileBytes) {
    const [api, id] = [this.api!, this.sessionId!];
    if (!this.keepsBytes) throw new ToolError('unsupported', 'This engine loses changed bytes when a project is opened again. Install a newer one to edit them.');
    if (!api.setWriteMode(id, 1)) throw new Error(api.getLastError(id) || 'Could not unlock the file.');
    try {
      const report = this.commandResult(command);
      const lost = api.commitChanges(id) ? undefined : api.getLastError(id) || 'Write commit failed.';
      const after = this.file!.take();
      return { report: { ...report, error: report.error ?? lost }, image: before.same(after) ? undefined : after };
    } finally {
      if (this.api && !api.setWriteMode(id, 0)) this.close();
    }
  }

  // 'oob' in a raw command moves the file. true if it did.
  followBase(): boolean {
    if (this.target || !this.ownBase) return false;
    const base = openedBase(this.read, this.filePath);
    if (!base || base === (this.loadBase ?? this.ownBase)) return false;
    this.loadBase = base === this.ownBase ? undefined : base;
    this.openedMaps = knownMaps(this.read);
    return true;
  }

  get settingScope() {
    return { opened: this.openedSettings, raw: Boolean(this.target) };
  }

  commandCatalog(): Record<string, unknown> {
    if (!this.api?.catalog || this.sessionId === null) return {};
    return JSON.parse(this.api.catalog(this.sessionId));
  }

  cmdj(command: string): unknown {
    const out = this.cmd(command).trim();
    if (!out) return null;
    return parseNativeJson(out);
  }

  private forget() {
    this.lists.clear();
    this.lastSave = undefined;
  }

  // the last save, when nothing but reading was done since. a new one can differ in the seek and in what rizin finds out about a
  // function only when it lists it. exactly asks for the last save only when no command ran since.
  savedRzdb(exactly = false): Uint8Array | null {
    const { lastSave } = this;
    const same = lastSave && !(exactly && lastSave.used) && lastSave.record === JSON.stringify(this.record);
    return same ? lastSave.project : this.saveRzdb();
  }

  saveRzdb(): Uint8Array | null {
    if (this.sessionId == null || !this.api || !this.module) return null;
    const [api, id] = [this.api, this.sessionId];
    if (!saveAtBase(this.read, this.loadBase ?? this.ownBase, () => api.saveProject(id, this.projectPath, 0))) return null;
    const data = this.module.FS.readFile(this.projectPath, { encoding: 'binary' });
    const maps = mapChanges(this.read, this.openedMaps);
    if (maps) [this.record.maps, this.lostMaps] = [maps.changes, maps.lost];
    if (!(data instanceof Uint8Array)) return null;
    const project = writeRecord(data, this.record);
    this.lastSave = { project, record: JSON.stringify(this.record), used: false };
    return project;
  }

  close(): void {
    this.forget();
    if (this.sessionId != null && this.api) {
      try {
        this.api.closeSession(this.sessionId);
      } catch { /* ignore */ }
    }
    for (const path of [this.filePath, this.projectPath, this.debugFile?.path]) {
      if (!path) continue;
      try { this.module?.FS.unlink(path); } catch { /* File was never staged. */ }
    }
    this.commandFiles?.close();
    this.filePath = this.projectPath = '';
    this.file = null;
    this.debugFile = undefined;
    this.sessionId = null;
    this.liveContextId = null;
    this.target = this.loadBase = this.ownBase = undefined;
    this.record = emptyRecord();
    // the code of a plugin that a command loaded can have changed the engine, so the next project starts a new one.
    if (this.module?.linkedPlugins?.length !== this.linked) this.module = this.api = null;
  }
}

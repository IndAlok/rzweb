import { beforeChanges, forkContext, getContext, getRevision, listRevisionMeta, recordAnalysisJob } from '@/lib/rizin/contextStore';
import { hashFile } from '@/lib/rizin/fileImport';
import { originalOf } from '@/lib/rizin/library';
import { libraryProject } from '@/lib/rizin/linkedLibraries';
import { sameNames, tabTitle } from '@/lib/rizin/tabNames';
import type { ProjectFile } from '../../mcp/src/projectFiles';
import { readBeginning, startAgain as startAgainWith, type Beginning } from '@/lib/rizin/startAgain';
import { SaveRecovery } from '@/components/file/SaveRecovery';
import { AnalysisBar } from '@/components/file/AnalysisBar';
import { EngineStatus } from '@/components/file/EngineStatus';
import { LeaveDialog, type LeaveQuestion, type UnsavedTab } from '@/components/file/LeaveDialog';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { describeChanges, describeRequest, hasUnsavedWork, saveTogether } from '@/lib/rizin/closing';
import { unsavedScript } from '@/stores/scriptPanel';
import { emptyGraph } from '@/lib/rizin/graphs';
import { locate, neighbour, type Located } from '@/lib/rizin/navigation';
import { historyKey } from '@/lib/shortcuts';
import { viewsOf } from '@/lib/views';
import { readHighlights, type AnnotationEdit } from '../../mcp/src/annotation';
import type { WorkspaceQuery } from '../../mcp/src/workspaceSearch';
import type { AnalysisPlan } from '../../mcp/src/passes';
import { OpenDialog } from '@/components/file/OpenDialog';
import { useProjectFiles } from '@/components/file/ProjectFiles';
import { Reading } from '@/components/file/Reading';
import { useWork } from '@/components/file/Work';
import { ProjectNotes } from '@/components/file/ProjectNotes';
import { RevisionHistory } from '@/components/file/RevisionHistory';
import type { ProjectFormat } from '@/lib/rizin/projectBundle';
import { address64 } from '@/lib/rizin/mappedPage';
import { fileLinks } from '../../mcp/src/fileLinks';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import type { Companion } from '@/stores/tabStore';
import { LocationBar } from '@/components/ui/LocationBar';
import { LocationPath } from '@/components/ui/LocationPath';
import { downloadBytes } from '@/lib/utils/download';
import { formatAddress } from '@/lib/utils/format';
import { tabState } from '@/lib/utils/tabState';
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, Suspense, type ChangeEvent } from 'react';
import { flushSync } from 'react-dom';
import { useBlocker, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Panel, Group, Separator } from 'react-resizable-panels';

import { listingEngines } from '../../mcp/src/decompiler';
import { useFileStore, useRizinStore, useUIStore, useSettingsStore, useTabStore, type ActivePanel } from '@/stores';
import { createRizinWorker, destroyRizinWorker, getCachedVersions, RizinInstance, findFunctionAt, type RizinNotice, type AnalysisJob, type RzwebContext } from '@/lib/rizin';
import { useBookmarks, useEngineData, useKeyboardShortcuts, useListing, useMedia, useNavigation, usePanelSize, useSourceLines, ViewMemory, type Screen } from '@/hooks';
import { RangeChoice } from '@/components/views/MappedRanges';
import { SourceDialog } from '@/components/views/SourceText';
import type { SourceLine } from '../../mcp/src/sourceLines';
import { RizinTerminal } from '@/components/terminal';
import { lazyView } from '@/components/ui/lazyView';
import { OfflineRecoveryLink } from '@/components/OfflineRecoveryLink';
import { HexView, FunctionsView, StringsView, GraphView, CodeView, PinnedCode, ImportsView, ExportsView, SectionsView, HeaderInfoPanel, XrefsView, DecompilerView, FlagsView, CallGraphView } from '@/components/views';

// Code-split the script editor so CodeMirror only loads when Scripts is opened.
const WorkspaceSearch = lazyView(() => import('@/components/views/WorkspaceSearch').then(m => m.WorkspaceSearch));
const ProjectComparison = lazyView(() => import('@/components/views/ProjectComparison').then(m => m.ProjectComparison));
const ComparisonDialog = lazyView(() => import('@/components/views/ProjectComparison').then(m => m.ComparisonDialog));
const AnalysisDialog = lazyView(() => import('@/components/views/AnalysisDialog').then(m => m.AnalysisDialog));
const AnalysisInspector = lazyView(() => import('@/components/views/AnalysisInspector').then(m => m.AnalysisInspector));
const ExplorerView = lazyView(() => import('@/components/views/ExplorerView').then(m => m.ExplorerView));
const ScriptsView = lazyView(() => import('@/components/views/ScriptsView').then((m) => m.ScriptsView));
import { Button, Progress, Badge, Tabs, TabsList, TabsTrigger, CommandPalette, SettingsDialog, ShortcutsDialog, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui';
import { cn } from '@/lib/utils';
import { Menu, X, Terminal as TerminalIcon, Settings, FileCode, Home, AlertTriangle, Save, FolderOpen, ArrowLeftRight, ChevronLeft, ChevronRight, Pencil, Download, Plus, Camera, History, Search, Microscope } from 'lucide-react';
import type { RzFunction, RzString, RzImport, RzExport, RzSection } from '@/types/rizin';

type TabRuntime = {
  instance: RizinInstance;
  ready: boolean;
  // its tab has been on screen since it started.
  shown?: true;
  promise: Promise<void>;
  // the last save, kept here because the store can be locked when the question about it comes up.
  head: string | null;
  savedAt?: number;
};

const SAVE_LIMIT_MS = 5000;
const keptViews = tabState(() => new Map<string, unknown>());
const PANES: readonly Companion[] = ['hex', 'terminal', 'graph', 'disasm', 'decompiler', 'comparison'];
const NO_GRAPH = emptyGraph();

const linksOf = (info: Record<string, unknown> | null | undefined, imageSize: number, raw: boolean) =>
  fileLinks((info?.maps ?? []) as unknown[], (info?.files ?? []) as unknown[], imageSize, raw);

const tabById = (id: string) => useTabStore.getState().tabs.find(tab => tab.id === id);

function releaseRuntime(entry: TabRuntime) {
  void entry.instance.close().catch(error => console.error('Worker shutdown failed', error));
}

// an engine that ended during analysis could not record it.
function recordInterrupted(id: string, { job }: RizinInstance) {
  if (job?.status === 'analyzing' && job.contextId === id) {
    void recordAnalysisJob(id, job.id, 'failed').catch(() => undefined);
  }
}

function describeTab(id: string, { instance, head, savedAt }: TabRuntime, failed = false): UnsavedTab {
  const working = 'Rizin is still working on ' + describeRequest(instance.waiting[0]) + '.';
  const unsaved = (instance.saveIssue?.message ?? 'This project could not be saved.') + ' Keep it open to export a copy.';
  return {
    id, name: tabById(id)?.file.name ?? '', reason: instance.failure ? 'Rizin stopped.' : failed ? unsaved : working,
    project: { savedAt, saved: head != null, temporary: !!instance.temporary },
  };
}

export default function AnalysisPage() {
  const navigate = useNavigate();

  const { clearCurrentFile, currentFile: launchedFile } = useFileStore();
  const { tabs, sizeCompanion, setCompanion, activeTabId, openTab, closeTab, setActiveTab, updateTab, replaceProject, reset: resetTabs } = useTabStore();
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const currentFile = activeTab?.file ?? null;
  const { isLoading, setLoading, loadProgress, setLoadProgress, loadPhase, setLoadPhase, loadMessage, setLoadMessage, setCachedVersions, error: loadError, setError } = useRizinStore();
  const { setSettingsDialogOpen, currentAddress, listing: asked, seeks, currentView, viewFilter } = useUIStore();
  const { ioCache, maxOutputSizeMb, sidebarOpen, sidebarSize, toggleSidebar, setSidebarSize } = useSettingsStore();
  // a phone held sideways has no height to share.
  const stacked = useMedia('(max-width: 599px), (orientation: portrait)');
  const panelDirection = stacked ? 'vertical' : 'horizontal';
  const sidebarWidth = (sidebarSize[panelDirection] ?? (stacked ? 34 : 20)) + '%';
  const sidebarPanel = usePanelSize(sidebarWidth, sidebarOpen);
  // Each tab holds a full WASM worker, so cap the count (tighter on mobile).
  const maxTabs = useMedia('(max-width: 767px), (orientation: portrait)') ? 3 : 8;
  const atTabLimit = tabs.length >= maxTabs;

  const [mappedAddress, setMappedAddress] = useState<string | null>(null);
  const [attached, setAttached] = useState<{ id: string; instance: RizinInstance } | null>(null);
  // a tab that was just selected never sees the engine of the previous one.
  const activeInstance = attached && attached.id === activeTabId ? attached.instance : null;
  const [analysisReady, setAnalysisReady] = useState(false);
  const [analysisRevision, setAnalysisRevision] = useState(0);
  const [alerts, setAlerts] = useState<RizinNotice[]>([]);
  const [searchOpen, setSearchOpen] = useState<boolean | WorkspaceQuery>(false);
  const [comparison, setComparison] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [inspector, setInspector] = useState(false);
  const [savingProject, setSavingProject] = useState(false);
  const { run: readFirst, view: reading } = useWork('Saving project');
  const [opening, setOpening] = useState<{ file: File; source?: RzwebContext; beginning?: Beginning; address?: Address } | null>(null);
  // where a tab goes once its engine is ready.
  const [arrival, setArrival] = useState<{ id: string; address: Address } | null>(null);
  const [writeMode, setWriteMode] = useState(false);
  const [changes, setChanges] = useState('');
  const [pendingSave, setPendingSave] = useState(false);
  const [togglingWriteMode, setTogglingWriteMode] = useState<RizinInstance | null>(null);
  const [exportingBinary, setExportingBinary] = useState(false);
  const [job, setJob] = useState<AnalysisJob | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [sessionReady, setSessionReady] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [withFiles, setWithFiles] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [questions, setQuestions] = useState<LeaveQuestion[]>([]);
  const addInputRef = useRef<HTMLInputElement>(null);
  const fileTabs = useRef<HTMLDivElement>(null);
  const instancesRef = useRef(new Map<string, TabRuntime>());
  const leavingRef = useRef(new Set<string>());

  // the binary launched on the home page joins the tabs that are still open.
  useEffect(() => {
    if (launchedFile) {
      clearCurrentFile();
      if (atTabLimit && !tabs.some(tab => tab.id === launchedFile.id)) {
        toast.error(`Up to ${maxTabs} binaries can be open at once. Close one, then open ${launchedFile.name} again.`);
      } else openTab(launchedFile);
    } else if (!tabs.length) navigate('/');
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const instances = instancesRef.current;
    const warn = (event: BeforeUnloadEvent) => {
      if (![...instances.values()].some(({ instance }) => instance.temporary || hasUnsavedWork(instance) || unsavedScript(instance))) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      for (const entry of instances.values()) {
        releaseRuntime(entry);
      }
      instances.clear();
      const workspace = useTabStore.getState();
      for (const { id, file } of workspace.tabs) if (file.temporary) workspace.closeTab(id);
    };
  }, []);

  const functions = useMemo<RzFunction[]>(() => {
    void analysisRevision;
    if (!activeInstance?.analysis || !analysisReady) return [];
    return activeInstance.analysis.functions as RzFunction[];
  }, [activeInstance, analysisReady, analysisRevision]);

  const strings = !activeInstance?.analysis || !analysisReady
    ? []
    : activeInstance.analysis.strings as RzString[];

  const imports = !activeInstance?.analysis || !analysisReady
    ? []
    : activeInstance.analysis.imports as RzImport[];

  const exports = !activeInstance?.analysis || !analysisReady
    ? []
    : activeInstance.analysis.exports as RzExport[];

  const sections = useMemo<RzSection[]>(() => {
    void analysisRevision;
    if (!activeInstance?.analysis || !analysisReady) return [];
    const loaded = activeInstance.currentFile;
    if (loaded?.target) {
      const regions = loaded.target.regions ?? [{ address: loaded.target.base, offset: 0, size: activeInstance.imageSize }];
      return regions.map(({ address, offset, size }, i) => ({
        name: regions.length === 1 ? 'raw' : 'raw.' + i, vaddr: address, paddr: offset, size,
        vsize: size, perm: writeMode ? 'rwx' : 'r-x', type: 'raw', flags: [],
      }));
    }
    return activeInstance.analysis.sections as RzSection[];
  }, [activeInstance, analysisReady, analysisRevision, writeMode]);

  const companion = activeTab?.companion ?? 'none';
  const pane = activeTab?.pane;
  const pinned = pane?.places[pane.index];
  // two terminals would be the same one.
  const showCompanion = !!activeInstance && companion !== 'none' && !(companion === 'terminal' && currentView === 'terminal');
  const companionWidth = (activeTab?.paneWidth ?? 42) + '%';
  const companionPanel = usePanelSize(companionWidth, showCompanion);
  const imageSize = activeInstance?.imageSize ?? currentFile?.size ?? 0;
  const infoPayload = !activeInstance?.analysis || !analysisReady
    ? null
    : activeInstance.analysis.info as Record<string, unknown> | null;
  const rawTarget = Boolean(activeInstance?.currentFile?.target);
  const links = useMemo(() => linksOf(infoPayload, imageSize, rawTarget), [infoPayload, imageSize, rawTarget]);
  const linkedOffset = activeTab?.pinnedOffset ?? links.offsetOf(currentAddress);
  const reports = activeInstance?.analysis?.reports;

  // The hex view shows the raw file at physical offsets (like a hex editor).
  const hexLayout = useMemo(() => ({ base: 0, size: imageSize }), [imageSize]);

  const source = {
    rizin: activeInstance, revision: analysisRevision, ready: !!activeInstance?.analysis && analysisReady, functions,
    known: !/unavailable|failed/.test(reports?.functions?.status ?? ''),
  };
  const code = useListing(source, currentView, currentAddress, asked,
    currentView === 'disasm' || (companion === 'disasm' && !pinned), currentView === 'graph' || companion === 'graph');
  const { fn, target } = code;
  const functionNames = useMemo(() => new Map(functions.map(({ offset, name }) => [addressValue(offset)!, name])), [functions]);
  const highlights = useEngineData(activeInstance, 'highlights', analysisRevision,
    async rz => readHighlights(await rz.executeCommand('ecHj')), currentView === 'disasm' || companion === 'disasm').value;
  const sourceLines = useSourceLines(activeInstance, activeTabId, analysisRevision, currentView === 'disasm' || companion === 'disasm');
  const [sourceAt, setSourceAt] = useState<SourceLine | null>(null);
  const listedFiles = useEngineData(activeInstance, 'files', analysisRevision, rz => rz.projectFiles(), historyOpen).value ?? [];

  // what is on screen when slower work ends.
  const shown = useRef<Screen>(null!);
  shown.current = { instance: activeInstance, target, lines: code.lines, functions, links };

  const succeeded = useCallback((instance: RizinInstance, message: string) => {
    toast.success(shown.current.instance === instance ? message : message + ' in ' + instance.currentFile?.name);
  }, []);

  // an engine that was ended on purpose has nothing to report.
  const reportFailure = useCallback((instance: RizinInstance, error: unknown) => {
    if (!instance.failure && [...instancesRef.current.values()].some(entry => entry.instance === instance)) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const navigation = useNavigation(activeTabId, activeInstance, shown, reportFailure);
  const trail = navigation.trail();
  useKeyboardShortcuts(navigation);
  const { marks, setBookmark } = useBookmarks(currentFile?.id ?? null, activeInstance, analysisRevision);
  const locateText = useCallback((text: string) => locate(activeInstance!, text, functions, links, imageSize),
    [activeInstance, functions, links, imageSize]);
  const openPlace = useCallback((place: Located) => {
    if ('shared' in place) return setSearchOpen({ mode: 'records', search: { domain: 'symbols', query: place.shared, exact: true, caseSensitive: true } });
    navigation.open(place);
    if (typeof place.address === 'string') setMappedAddress(address64(place.address));
  }, [navigation]);

  const analyze = useCallback((instance: RizinInstance) => {
    void instance.startAnalysis().catch(error => reportFailure(instance, error));
  }, [reportFailure]);

  // each engine is followed as long as it runs, also behind another tab.
  const watch = useCallback((entry: TabRuntime) => {
    const { instance } = entry;
    const owner = () => useTabStore.getState().tabs.find(({ id }) => instancesRef.current.get(id) === entry);
    instance.onJob(({ status, phase, message }) => {
      const tab = status === 'idle' && phase === 'idle' && owner();
      if (tab) toast.success(tab.id === useTabStore.getState().activeTabId ? message : tab.file.name + ': ' + message);
    });
    instance.onStateChanged(() => {
      if (entry.ready && instance.head !== entry.head) entry.savedAt = Date.now();
      entry.head = instance.head;
      const workspace = useTabStore.getState();
      const tab = owner();
      if (!tab) return;
      const phase = !instance.failure && instance.job?.status === 'analyzing' ? instance.job.phase : undefined;
      if (phase !== tab.phase) workspace.updateTab(tab.id, { phase });
      const failed = instance.failure ?? (instance.job?.status === 'failed' ? instance.job : null);
      const trouble = !failed ? undefined : instance.failure ? 'Rizin stopped' : 'Analysis failed';
      if (trouble !== tab.trouble) {
        workspace.updateTab(tab.id, { trouble });
        if (failed && tab.id !== workspace.activeTabId) toast.error(`${trouble} in ${tab.file.name}: ${failed.message}`);
      }
      if (instance.failure && instance.job?.status === 'analyzing') {
        workspace.updateTab(tab.id, { stopped: true });
        recordInterrupted(tab.id, instance);
      }
    });
  }, []);

  // follows the shown engine before its next event can arrive.
  useLayoutEffect(() => {
    // Reset edit flags. The open response reports the real write-mode.
    setWriteMode(activeInstance?.isWriteMode ?? false);
    setChanges(activeInstance ? describeChanges(activeInstance) : '');
    setPendingSave(activeInstance?.pendingSave ?? false);
    setJob(activeInstance?.job ?? null);

    if (!activeInstance) {
      setAlerts([]);
      return;
    }

    setAlerts(activeInstance.allNotices);

    const unsubscribeAnalysis = activeInstance.onAnalysisChanged(() => {
      setAnalysisReady(true);
      setAnalysisRevision(v => v + 1);
    });

    const unsubscribeNotice = activeInstance.onNotice((notice) => {
      setAlerts(prev => {
        if (prev.some(item => item.code === notice.code && item.message === notice.message && item.detail === notice.detail)) {
          return prev;
        }
        return [...prev, notice];
      });
    });

    const unsubscribeState = activeInstance.onStateChanged(() => {
      if (activeInstance.failure) {
        const id = useTabStore.getState().activeTabId;
        const owner = id && instancesRef.current.get(id);
        if (!owner || owner.instance !== activeInstance) return;
        navigation.leave();
        instancesRef.current.delete(id);
        setAnalysisReady(false);
        setAttached(null);
        setLoadPhase('error');
        setLoading(false);
        const message = tabById(id)?.file.temporary
          ? 'Reopening starts again with the original bytes. Private edits were in memory.'
          : 'Retry to open the last saved revision. Unsaved changes may have been lost.';
        setError('Rizin worker stopped. ' + message + ' ' + activeInstance.failure.message);
        return;
      }
      setWriteMode(activeInstance.isWriteMode);
      setChanges(describeChanges(activeInstance));
      setPendingSave(activeInstance.pendingSave);
      setJob(activeInstance.job);
    });

    return () => {
      unsubscribeAnalysis();
      unsubscribeNotice();
      unsubscribeState();
    };
  }, [activeInstance, navigation, setError, setLoadPhase, setLoading]);

  useEffect(() => {
    if (!currentFile) return;
    setAttached(null);
    setMappedAddress(null);
    setInspector(false);
    setComparison(false);
    setAnalysisOpen(false);
    setSearchOpen(false);
    setHistoryOpen(false);
    const tabId = currentFile.id;
    const file = currentFile;
    const loadingWorker = new AbortController();
    let cancelled = false;

    const attach = async () => {
      setError(null);
      setAnalysisReady(false);
      setAlerts([]);

      let entry = instancesRef.current.get(tabId);
      const needsLoad = !entry || !entry.ready;
      if (needsLoad && !cancelled) {
        setLoading(true);
        setLoadPhase(entry ? 'analyzing' : 'initializing');
        setLoadProgress(entry ? 78 : 0);
      }

      try {
        if (!entry) {
          const worker = await createRizinWorker({
            signal: loadingWorker.signal,
            onProgress: ({ phase, progress, message }) => {
              if (cancelled) return;
              setLoadPhase(phase);
              setLoadProgress(progress);
              setLoadMessage(message);
            },
          });
          if (cancelled) {
            destroyRizinWorker(worker);
            return;
          }
          void getCachedVersions().then(setCachedVersions);
          const rz = new RizinInstance(worker);
          if (!cancelled) {
            setLoadPhase('processing');
            setLoadProgress(78);
            setLoadMessage('Opening binary...');
          }
          const promise = rz.open(file, {
            ioCache,
            analysisDepth: file.analysisDepth,
            maxOutputBytes: maxOutputSizeMb * 1024 * 1024,
            enableCache: false,
            contextId: file.temporary ? undefined : tabId,
            deferAnalysis: true,
            extraArgs: ['-e', 'scr.color=0', '-e', 'scr.utf8=false'],
          }, file.projectData);
          entry = { instance: rz, ready: false, promise, head: null };
          const opened = entry;
          instancesRef.current.set(tabId, opened);
          watch(opened);
          await promise;
          opened.ready = true;
          if (!file.temporary) void listRevisionMeta(tabId).then(history => {
            opened.savedAt ??= history.find(({ id }) => id === opened.head)?.createdAt;
          }).catch(() => undefined);
          // anything that was analyzed or edited before stays as it was saved.
          const fresh = rz.analysisState === 'new';
          if (fresh && rz.analyzed.wanted && !tabById(tabId)?.stopped && instancesRef.current.get(tabId) === opened) analyze(rz);
          if (!cancelled) {
            toast.success(fresh ? 'Binary opened' : 'Restored context');
          }
        } else if (entry.instance.failure) {
          throw new Error('The worker stopped while this tab was inactive. Retry to reopen the file. Unsaved changes may have been lost.');
        } else if (!entry.ready) {
          await entry.promise;
          entry.ready = true;
        }
      } catch (error) {
        const failed = instancesRef.current.get(tabId);
        if (failed && failed === entry) {
          instancesRef.current.delete(tabId);
          releaseRuntime(failed);
        }
        if (!cancelled) {
          console.error('Failed to load Rizin:', error);
          setError(String(error));
          setLoadPhase('error');
          setLoading(false);
          toast.error(`Failed to load Rizin: ${error}`);
        }
        return;
      }

      if (cancelled) return;
      const rz = entry.instance;
      setLoading(false);
      setLoadPhase('ready');
      setAttached({ id: tabId, instance: rz });
      setAnalysisReady(true);
      setAnalysisRevision(v => v + 1);
      setSessionReady(true);

      const fresh = !tabById(tabId)?.trail.places.length;
      navigation.arrive(rz, linksOf(rz.analysis?.info as Record<string, unknown> | null, rz.imageSize, Boolean(rz.currentFile?.target)), !entry.shown);
      entry.shown = true;
      const entrypoint = address64(rz.getCurrentAddress());
      if (fresh && typeof addressValue(entrypoint) === 'string') setMappedAddress(entrypoint);
    };

    void attach();
    return () => {
      cancelled = true;
      loadingWorker.abort();
    };
    // Re-attach only when the active tab changes. Config is read at attach time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFile?.id, loadAttempt]);

  const ask = useCallback((question: LeaveQuestion) => setQuestions(list => list.some(({ id }) => id === question.id)
    ? list.map(item => item.id === question.id ? question : item) : [...list, question]), []);

  // ends the engines of these tabs. asks first when script text or changes would be lost. false keeps all of them.
  const leave = useCallback(async (ids: string[]) => {
    const leaving = leavingRef.current;
    if (ids.some(id => leaving.has(id))) return false;
    const open = ids.flatMap(id => {
      const entry = instancesRef.current.get(id);
      return entry?.ready ? [{ id, entry }] : [];
    });
    const secret = open.filter(({ entry }) => entry.instance.temporary);
    if (secret.length && !window.confirm(secret.length === 1
      ? 'Close private tab and discard its contents? Cancel to export a copy first.'
      : 'Close private tabs and discard their contents? Cancel to export copies first.')) return false;
    const key = 'leave ' + ids.join();
    const scripts = open.flatMap(({ id, entry: { instance } }) => {
      const script = !instance.temporary && unsavedScript(instance);
      return script ? [{ id, name: tabById(id)?.file.name ?? '', reason: `The script “${script}” has unsaved text. The project itself is saved first.` }] : [];
    });
    ids.forEach(id => leaving.add(id));
    if (scripts.length) {
      const close = await new Promise<boolean>(answer => ask({ id: key, kind: 'close', tabs: scripts, waiting: false, answer }));
      setQuestions(list => list.filter(({ id }) => id !== key));
      if (!close) {
        ids.forEach(id => leaving.delete(id));
        return false;
      }
    }
    const unsaved = open.filter(({ entry }) => !entry.instance.temporary && hasUnsavedWork(entry.instance));
    const notice = setTimeout(() => {
      if (unsaved.length) toast.loading('Saving ' + unsaved.map(({ id }) => tabById(id)?.file.name).join(', ') + '…', { id: key });
    }, 100);
    try {
      const lost = await saveTogether(unsaved.map(({ entry }) => entry.instance), SAVE_LIMIT_MS, (left, failed, answer) => {
        toast.dismiss(key);
        ask({
          id: key, kind: 'close', waiting: failed.size < left.length, answer,
          tabs: unsaved.filter(({ entry }) => left.includes(entry.instance))
            .map(({ id, entry }) => describeTab(id, entry, failed.has(entry.instance))),
        });
      });
      if (!lost) return false;
      for (const id of ids) {
        const entry = instancesRef.current.get(id);
        if (!entry) continue;
        instancesRef.current.delete(id);
        if (lost.includes(entry.instance)) {
          entry.instance.abandon();
          recordInterrupted(id, entry.instance);
        } else releaseRuntime(entry);
      }
      return true;
    } finally {
      clearTimeout(notice);
      toast.dismiss(key);
      setQuestions(list => list.filter(({ id }) => id !== key));
      ids.forEach(id => leaving.delete(id));
    }
  }, [ask]);

  const blocker = useBlocker(useCallback(() => [...instancesRef.current.values()].some(({ ready, instance }) =>
    ready && (instance.temporary || hasUnsavedWork(instance) || unsavedScript(instance))), []));
  const blockerRef = useRef(blocker);
  blockerRef.current = blocker;
  const blocked = blocker.state === 'blocked';
  useEffect(() => {
    if (!blocked) return;
    void leave([...instancesRef.current.keys()]).then(left => {
      const { proceed, reset } = blockerRef.current;
      if (left) proceed?.();
      else reset?.();
    });
  }, [blocked, leave]);

  // gives up the running engine and opens the last saved revision in a new one.
  const reopen = useCallback((id: string, { instance }: TabRuntime) => {
    navigation.leave();
    instancesRef.current.delete(id);
    updateTab(id, { phase: undefined });
    instance.abandon();
    recordInterrupted(id, instance);
    setAttached(null);
    setLoadAttempt(attempt => attempt + 1);
  }, [navigation, updateTab]);

  // the only way out of a request that never returns.
  const restartEngine = useCallback(() => {
    const id = useTabStore.getState().activeTabId;
    const entry = id ? instancesRef.current.get(id) : undefined;
    const since = entry?.instance.busySince;
    if (!id || !entry?.ready || since == null || leavingRef.current.has(id)) return;
    leavingRef.current.add(id);
    const answer = (stop: boolean) => {
      clearInterval(timer);
      leavingRef.current.delete(id);
      setQuestions(list => list.filter(question => question.id !== id));
      if (!stop || instancesRef.current.get(id) !== entry) return;
      if (entry.instance.job?.status === 'analyzing') updateTab(id, { stopped: true });
      reopen(id, entry);
    };
    // it may finish after all.
    const timer = setInterval(() => {
      if (entry.instance.busySince !== since) answer(false);
    }, 250);
    ask({ id, kind: 'stop', waiting: true, answer, tabs: [describeTab(id, entry)] });
  }, [ask, reopen, updateTab]);

  const handleFunctionSelect = useCallback((fcn: RzFunction) => {
    if (target?.linear === false && target.address === addressValue(fcn.offset)) setAnalysisRevision(v => v + 1);
    navigation.openFunction(fcn.offset);
  }, [navigation, target]);
  // any analysis ends what this notice says.
  const warnings = alerts.filter(({ code }) => code !== 'auto-analysis-disabled' || activeInstance?.analysisState === 'new');
  const tableControls = {
    imageSize, source: async () => ({ project: await activeInstance!.exportedProject() }),
    onNavigate: navigation.openCode, onBeside: navigation.openBeside, onFile: navigation.openFile,
  };

  // the engine reports the change to every open view.
  const annotate = useCallback(async (edit: AnnotationEdit, message: string) => {
    if (!activeInstance) return false;
    try {
      const { changed } = await activeInstance.editAnnotation(edit);
      if (changed) succeeded(activeInstance, message);
      return true;
    } catch (error) {
      reportFailure(activeInstance, error);
      return false;
    }
  }, [activeInstance, succeeded, reportFailure]);
  const handleRenameFunction = useCallback((address: Address, value: string) =>
    annotate({ kind: 'function', address, value }, 'Function renamed'), [annotate]);
  const handleSetComment = useCallback((address: Address, value: string) =>
    annotate({ kind: 'comment', address, value }, value ? 'Comment set' : 'Comment removed'), [annotate]);

  const handleHighlight = useCallback((address: Address, value: string) =>
    void annotate({ kind: 'highlight', address, value }, value ? 'Highlight set' : 'Highlight removed'), [annotate]);

  const handleRunCommand = useCallback((command: string) => {
    if (activeTabId) updateTab(activeTabId, { command });
    navigation.openView('terminal');
  }, [activeTabId, updateTab, navigation]);

  const clearPendingCommand = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { command: undefined });
  }, [activeTabId, updateTab]);

  const typeCommand = (draft: string) => {
    if (activeTabId) updateTab(activeTabId, { draft });
    navigation.openView('terminal');
  };
  const clearDraft = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { draft: undefined });
  }, [activeTabId, updateTab]);

  const openScript = (text: string) => {
    if (activeTabId) updateTab(activeTabId, { script: text });
    navigation.openView('scripts');
  };
  const clearSentScript = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { script: undefined });
  }, [activeTabId, updateTab]);

  const handleSaveProject = useCallback(async (format: ProjectFormat = 'bundle', attached = !!currentFile?.temporary) => {
    if (!activeInstance || !currentFile) return;

    const save = async (fileHash?: string) => {
      const data = await activeInstance.exportProject(format, attached, fileHash);
      const baseName = currentFile.name.replace(/[\\/:*?"<>|]+/g, '_') || 'rzweb-project';
      const extension = { bundle: 'rzwebprj', 'without-file': 'without-file.rzwebprj', legacy: 'v1.rzwebprj', raw: 'rzdb' }[format];
      downloadBytes(data, `${baseName}.${extension}`);
      toast.success('Project download started');
    };
    setSavingProject(true);
    try {
      // a large private file was not hashed when it was opened.
      const { data: file } = currentFile;
      if (format === 'raw' || activeInstance.fileHash || !(file instanceof File)) await save();
      else await readFirst('Reading ' + file.name, async (signal, report) =>
        save(await hashFile(file, { signal, onProgress: done => report(done, file.size) })));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save project.');
    } finally {
      setSavingProject(false);
    }
  }, [activeInstance, currentFile, readFirst]);

  const handleToggleWriteMode = useCallback(async () => {
    if (!activeInstance) return;
    setTogglingWriteMode(activeInstance);
    try {
      const next = await activeInstance.setWriteMode(!writeMode);
      succeeded(activeInstance, next ? 'Editing unlocked' : 'Editing locked');
    } catch (error) {
      reportFailure(activeInstance, error);
    } finally {
      setTogglingWriteMode(instance => instance === activeInstance ? null : instance);
    }
  }, [activeInstance, writeMode, succeeded, reportFailure]);

  const handleExportBinary = useCallback(async () => {
    if (!activeInstance) return;
    setExportingBinary(true);
    try {
      const { data, name } = await activeInstance.exportBinary();
      const safeName = (name || 'binary').replace(/[\\/:*?"<>|]+/g, '_');
      // foo.exe becomes foo.patched.exe so the extension stays valid.
      const dot = safeName.lastIndexOf('.');
      const downloadName = dot > 0 ? `${safeName.slice(0, dot)}.patched${safeName.slice(dot)}` : `${safeName}.patched`;
      downloadBytes(data, downloadName);
      toast.success('Binary download requested');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save binary');
    } finally {
      setExportingBinary(false);
    }
  }, [activeInstance]);

  const openFile = useCallback((file: LoadedFile) => {
    setOpening(null);
    if (atTabLimit && !tabById(file.id)) {
      toast.error(`Up to ${maxTabs} binaries can be open at once. ` + (file.temporary ? 'Close one first.' : `Close one, then open ${file.name} on the home page.`));
      return;
    }
    navigation.leave();
    openTab(file);
  }, [atTabLimit, maxTabs, navigation, openTab]);

  useEffect(() => {
    if (!arrival || attached?.id !== arrival.id || activeTabId !== arrival.id) return;
    setArrival(null);
    navigation.openCode(arrival.address);
  }, [arrival, attached, activeTabId, navigation]);

  // a project of rizin itself goes into the open binary.
  const loadDatabase = async (data: Uint8Array) => {
    if (!activeInstance) throw new Error('Open a binary before loading a raw Rizin project.');
    await activeInstance.importProject(data);
    succeeded(activeInstance, 'Project loaded');
    if (shown.current.instance !== activeInstance) return;
    navigation.refresh();
    setAnalysisRevision(v => v + 1);
    setAlerts(activeInstance.allNotices);
  };
  const projectFiles = useProjectFiles({ onOpen: openFile, onDatabase: loadDatabase });

  const handleSwitchTab = useCallback((id: string) => {
    if (id === activeTabId) return;
    navigation.leave();
    setActiveTab(id);
  }, [activeTabId, navigation, setActiveTab]);

  // the library that the project names, as the saved project of exactly this file or as a new one.
  const openLibrary = async (file: ProjectFile, address?: Address) => {
    if (!activeInstance) return;
    try {
      const project = currentFile?.temporary ? undefined : await libraryProject(file);
      if (project && tabById(project.id)) handleSwitchTab(project.id);
      else if (project) openFile(savedFile(project));
      else {
        const data = await activeInstance.projectFile(file.sha256);
        if (!data) throw new Error(`The bytes of ${file.path} are not stored here. Add the file with the SHA-256 ${file.sha256} again.`);
        setOpening({ file: new File([data as BlobPart], file.path.slice(file.path.lastIndexOf('/') + 1)), address });
      }
      if (project && address !== undefined && tabById(project.id)) setArrival({ id: project.id, address });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCloseTab = useCallback(async (id: string) => {
    if (!await leave([id])) return;
    flushSync(() => closeTab(id));
    if (!useTabStore.getState().tabs.length) navigate('/');
    // the button that had the focus is gone.
    fileTabs.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  }, [leave, closeTab, navigate]);

  const handleAddBinary = useCallback(() => {
    if (atTabLimit) {
      toast.error(`Up to ${maxTabs} binaries can be open at once.`);
      return;
    }
    addInputRef.current?.click();
  }, [atTabLimit, maxTabs]);

  const handleAddFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) setOpening({ file });
  };

  const openAnotherWay = async () => {
    try {
      const source = activeTabId ? await getContext(activeTabId) : undefined;
      if (!source) throw new Error('This saved project no longer exists.');
      const beginning = activeInstance ? await readBeginning(activeInstance, marks) : undefined;
      setOpening({ source, beginning, file: await originalOf(source) });
      setHistoryOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const analyzeAgain = async () => {
    if (!activeInstance || !currentFile) return;
    try {
      openFile(await startAgainWith(activeInstance, currentFile, marks));
    } catch (error) {
      reportFailure(activeInstance, error);
    }
  };

  const handleGoHome = useCallback(async () => {
    if (!await leave([...instancesRef.current.keys()])) return;
    resetTabs();
    navigate('/');
  }, [leave, resetTabs, navigate]);

  const handleSnapshot = useCallback(async () => {
    if (!activeInstance) return;
    setSnapshotting(true);
    try {
      const ok = await activeInstance.checkpoint();
      if (ok) succeeded(activeInstance, 'Snapshot saved');
      else toast.error('Snapshot failed');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Snapshot failed');
    } finally {
      setSnapshotting(false);
    }
  }, [activeInstance, succeeded]);

  const handleRestoreRevision = useCallback(async (revisionId: string, database: Uint8Array) => {
    if (!activeInstance || !activeTabId || useTabStore.getState().activeTabId !== activeTabId)
      throw new Error('The selected project is no longer active.');
    await activeInstance.importProject(database, revisionId);
    setAnalysisRevision((v) => v + 1);
    succeeded(activeInstance, 'Restored snapshot');
  }, [activeInstance, activeTabId, succeeded]);

  // puts a copy in the place of a project that does not open.
  const openCopy = useCallback((copy: RzwebContext) => {
    if (!currentFile) return;
    setHistoryOpen(false);
    replaceProject(currentFile.id, {
      ...currentFile, id: copy.id, name: copy.name, artifactHash: copy.artifactHash, loadBase: copy.loadBase, projectData: undefined,
    });
    toast.success('Opened a separate project as ' + copy.name);
  }, [currentFile, replaceProject]);

  const startAgain = async () => {
    if (!currentFile) return;
    try {
      const copy = await forkContext(currentFile.id, undefined, null);
      if (!copy) throw new Error('The original file is no longer stored.');
      openCopy(copy);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  const recoverFork = async (name: string) => {
    if (!currentFile || !activeTabId || !activeInstance) return;
    const owner = instancesRef.current.get(activeTabId);
    if (owner?.instance !== activeInstance) return;
    navigation.leave();
    const file = await activeInstance.forkLive(currentFile, name);
    if (instancesRef.current.get(activeTabId) === owner) {
      instancesRef.current.delete(activeTabId);
      instancesRef.current.set(file.id, owner);
      replaceProject(activeTabId, file);
    }
    toast.success('Saved a separate project as ' + file.name);
  };

  const reloadSaved = () => {
    const owner = activeTabId ? instancesRef.current.get(activeTabId) : undefined;
    if (activeTabId && owner && owner.instance === activeInstance) reopen(activeTabId, owner);
  };

  // a private tab has no snapshot and starts again from its file.
  const discardChanges = async () => {
    if (!activeInstance || !activeTabId) return;
    if (activeInstance.temporary) {
      if (window.confirm('Open the original file again? Your changes in this private tab will be lost.')) reloadSaved();
      return;
    }
    const last = beforeChanges(await listRevisionMeta(activeTabId));
    const saved = last && await getRevision(last.id);
    if (!saved) throw new Error('This project has no snapshot to go back to.');
    const state = saved.reason === 'open' ? 'initial project' : saved.reason === 'analysis' ? 'analysis' : 'snapshot';
    if (!window.confirm(`Go back to the ${state} of ${new Date(saved.createdAt).toLocaleString()}? ` +
      'Bytes, names, comments and analysis return to that state. The current state stays in the context history.')) return;
    if (!await activeInstance.flush()) throw new Error(activeInstance.saveIssue?.message ?? 'The current state could not be saved first.');
    await handleRestoreRevision(saved.id, saved.rzdb);
  };

  const handleCancelJob = useCallback(() => {
    if (activeInstance) void activeInstance.cancelAnalysis().catch(error => reportFailure(activeInstance, error));
  }, [activeInstance, reportFailure]);

  const handleStartAnalysis = useCallback(() => {
    if (!activeInstance || !activeTabId) return;
    updateTab(activeTabId, { stopped: undefined });
    analyze(activeInstance);
  }, [activeInstance, activeTabId, updateTab, analyze]);
  const handleRunPlan = (instance: RizinInstance, id: string) => (plan: AnalysisPlan) => {
    updateTab(id, { stopped: undefined });
    return instance.startAnalysis(plan);
  };

  const placed = !!(currentFile?.target || activeInstance?.loadBase);

  const flowGraph = activeInstance && {
    rizin: activeInstance, graph: code.graph.value ?? NO_GRAPH, owner: target?.address, currentAddress,
    emptyHint: code.graph.error ?? code.problem, loading: code.loading || code.graph.loading,
  };

  const rowActions = {
    names: functionNames, highlights, onComment: handleSetComment, onHighlight: handleHighlight, onShowInHex: navigation.openHex,
    onXrefs: (address: Address) => navigation.seek(address, 'xrefs'),
    onFlags: (address: Address) => navigation.seek(address, 'flags', formatAddress(address, 0)),
    sourceLines: currentFile?.target ? undefined : sourceLines, onSource: setSourceAt,
  };
  const disassembly = <CodeView key={activeTabId} code={code} address={currentAddress} jump={seeks} {...rowActions}
    onSelect={navigation.select} onNavigate={navigation.openCode} onBeside={navigation.openBeside}
    onPage={navigation.openPage} onInspect={() => setInspector(true)} />;
  const sameNamed = sameNames(tabs.map(({ file }) => file));
  const views = viewsOf(!!activeInstance && listingEngines(activeInstance.getCommandCatalog()).length > 0);
  const titleOf = (view: string) => views.find(({ id }) => id === view)?.title ?? 'Comparison';
  const decompiled = activeInstance && <DecompilerView key={activeTabId} onSeek={navigation.openCode} rizin={activeInstance}
    revision={analysisRevision} address={currentAddress} jump={seeks} onBeside={navigation.openBeside} />;

  if (isLoading && !sessionReady) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background">
        <div className="mb-8 rounded-full bg-primary/10 p-6">
          <TerminalIcon className="h-16 w-16 animate-pulse text-primary" />
        </div>
        <h2 className="mb-2 text-2xl font-semibold text-foreground">
          {loadPhase === 'downloading' ? 'Loading Rizin' : 'Opening binary'}
        </h2>
        <p className="mb-6 max-w-md text-center text-muted-foreground">
          Analysis starts after this page opens. That worker stays busy until it finishes.
        </p>
        <div className="w-80"><Progress aria-label="Opening" value={loadProgress} showValue /></div>
        <p className="mt-2 text-xs text-muted-foreground">{loadMessage}</p>
        <Button className="mt-4" variant="outline" onClick={() => activeTabId && handleCloseTab(activeTabId)}>
          Cancel opening
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <header className="shrink-0 border-b border-border bg-card">
        <h1 className="sr-only">{currentFile?.name}</h1>
        <div ref={fileTabs} role="group" aria-label="Open binaries" className="flex h-9 items-center gap-1 overflow-x-auto border-b border-border/70 bg-muted/30 px-2 scrollbar-hidden">
          {tabs.map((tab, index) => (
            <div
              key={tab.id}
              className={cn(
                'group flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-t border-b-2 px-2.5 text-xs transition-colors',
                tab.id === activeTabId
                  ? 'border-primary bg-background text-foreground'
                  : 'border-transparent text-muted-foreground hover:bg-accent/40'
              )}
            >
              <button
                type="button"
                title={tabTitle(tab.file)}
                aria-pressed={tab.id === activeTabId}
                className="flex h-full items-center gap-1.5 rounded-sm focus-visible:ring-2 focus-visible:ring-primary"
                onClick={() => handleSwitchTab(tab.id)}
                onKeyDown={event => {
                  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length
                    : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                    : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
                  if (target === -1) return;
                  event.preventDefault();
                  event.stopPropagation();
                  event.currentTarget.closest('[role="group"]')
                    ?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')[target]?.focus();
                  handleSwitchTab(tabs[target].id);
                }}
              >
                <FileCode className="h-3 w-3 shrink-0 opacity-70" />
                <span className="max-w-[140px] truncate">{tab.file.temporary && 'Private · '}{tab.file.name}</span>
                {sameNamed.has(tab.id) && <span className="font-mono text-[10px] text-muted-foreground">{sameNamed.get(tab.id)}</span>}
                {tab.phase && <span title="Analysis is running" className="text-[10px] text-warning">{tab.phase}</span>}
                {tab.trouble && (
                  <span title={tab.trouble} className="text-destructive">
                    <AlertTriangle className="h-3 w-3" />
                    <span className="sr-only">{tab.trouble}</span>
                  </span>
                )}
              </button>
              <button
                aria-label={`Close ${tab.file.name}`}
                onClick={() => handleCloseTab(tab.id)}
                className="ml-0.5 rounded p-0.5 opacity-0 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                title="Close tab"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          <input aria-label="Add binary" ref={addInputRef} type="file" className="hidden" onChange={handleAddFileSelected} />
          <button
            onClick={handleAddBinary}
            disabled={atTabLimit}
            className="ml-1 shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            title={atTabLimit ? `Limit of ${maxTabs} binaries reached` : 'Open another binary'}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex items-center gap-2 px-2 py-2 sm:px-4 [@media(max-height:480px)]:py-1">
          <div className="flex items-center gap-1 sm:gap-2">
            <Button variant="ghost" size="icon-sm" onClick={toggleSidebar}
              title={sidebarOpen ? 'Hide function list' : 'Show function list'}>
              {sidebarOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={handleGoHome} title="Back to Home">
              <Home className="h-4 w-4" />
            </Button>
            <div className="hidden items-center gap-2 sm:flex">
              <TerminalIcon className="h-5 w-5 text-primary" />
              <span className="text-sm font-bold tracking-tight text-foreground">RzWeb</span>
            </div>
            <TerminalIcon className="h-5 w-5 text-primary sm:hidden" />
          </div>

          {currentFile && (
            <Badge
              variant="outline"
              title={tabTitle(currentFile)}
              className="ml-1 hidden max-w-[40vw] truncate border-primary/20 bg-primary/5 py-1 text-[10px] font-mono md:flex"
            >
              <FileCode className="mr-1.5 h-3 w-3 shrink-0 text-primary" />
              <span className="truncate">{currentFile.name}</span>
            </Badge>
          )}

          <div className="ml-auto flex flex-wrap items-center justify-end gap-1 sm:shrink-0 sm:flex-nowrap sm:gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleToggleWriteMode}
              disabled={!activeInstance || togglingWriteMode === activeInstance}
              data-selected={writeMode || undefined}
              title={writeMode ? 'Lock editing' : 'Unlock editing'}
              className={cn(writeMode && 'text-warning bg-warning/10')}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleExportBinary}
              disabled={!activeInstance || exportingBinary}
              aria-label="Save binary"
              title={'Save binary\n' + changes}
              className="relative"
            >
              <Download className="h-4 w-4" />
              {activeInstance?.changes.download && (
                <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-amber-500 forced-colors:bg-[Highlight]" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => void handleSaveProject()}
              disabled={!activeInstance || savingProject}
              title={savingProject ? 'Saving project' : 'Save project'}
            >
              <Save className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => void handleSnapshot()}
              disabled={!activeInstance || !!currentFile?.temporary || snapshotting}
              title="Snapshot this context"
            >
              <Camera className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" title="Search workspace" aria-label="Search workspace"
              disabled={!activeInstance} onClick={() => setSearchOpen(true)}>
              <Search className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" title="Run analysis" aria-label="Run analysis"
              disabled={!activeInstance} onClick={() => setAnalysisOpen(true)}>
              <Microscope className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" title="Compare analysis" aria-label="Compare analysis"
              disabled={!activeInstance || !!currentFile?.temporary} onClick={() => {
                if (companion === 'comparison') setCompanion(activeTabId!, 'none');
                setComparison(true);
              }}>
              <ArrowLeftRight className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setHistoryOpen(true)}
              disabled={!(activeInstance || loadError) || !!currentFile?.temporary}
              title="Context history"
            >
              <History className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={projectFiles.choose}
              disabled={!activeInstance || !!currentFile?.temporary || savingProject}
              title="Load .rzdb project"
            >
              <FolderOpen className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setSettingsDialogOpen(true)} title="Settings">
              <Settings className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={handleGoHome} title="Exit">
              <X className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        </div>

        <div className="border-t border-border/70 px-2 py-2 sm:px-4 [@media(max-height:480px)]:py-1">
          <Tabs value={currentView} onValueChange={(v) => navigation.openView(v as ActivePanel)}>
            <div className="overflow-x-auto scrollbar-hidden">
              <TabsList aria-label="Views" className="h-9 min-w-max justify-start bg-muted/50">
                {views.map(({ id, title, icon: Icon }) => (
                  <TabsTrigger key={id} value={id} className="gap-1 px-2 text-xs sm:gap-1.5 sm:px-3">
                    <Icon className="h-3.5 w-3.5" /><span>{title}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>
        </div>
      </header>

      {activeInstance && currentFile && !currentFile.temporary && activeInstance.currentFile === currentFile && (
        <SaveRecovery key={currentFile.id} id={currentFile.id} name={currentFile.name} instance={activeInstance}
          exportProject={() => handleSaveProject()} fork={recoverFork} reload={reloadSaved} />
      )}

      <AnalysisBar instance={activeInstance} stopped={!!activeTab?.stopped}
        onStart={handleStartAnalysis} onCancel={handleCancelJob} onRestart={restartEngine} />

      {warnings.length > 0 && (
        <div className="border-b border-border bg-background px-3 py-2 sm:px-4">
          <div className="space-y-2">
            {warnings.map((alert) => (
              <div
                key={alert.id}
                role={alert.severity === 'error' ? 'alert' : 'status'}
                className={cn(
                  'rounded-md border px-3 py-2 text-sm',
                  alert.severity === 'error'
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : alert.severity === 'warning'
                      ? 'border-warning/40 bg-warning/10 text-warning'
                      : 'border-primary/30 bg-primary/10 text-foreground'
                )}
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-medium">{alert.message}</p>
                    {alert.detail && <p className="mt-1 text-xs">{alert.detail}</p>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-hidden">
        <Group orientation={panelDirection} onLayoutChanged={(layout, { isUserInteraction, requestedLayout: { sidebar } = layout }) => {
          if (isUserInteraction && sidebar) setSidebarSize({ [panelDirection]: sidebar });
        }}>
          {sidebarOpen && (
            <>
              <Panel
                id="sidebar"
                panelRef={sidebarPanel}
                defaultSize={sidebarWidth}
                minSize={stacked ? '22%' : '200px'}
                maxSize={stacked ? '55%' : '40%'}
                className="bg-card"
              >
                <FunctionsView key={activeTabId}
                  functions={functions}
                  tab={currentFile?.tab}
                  selected={fn ? target?.address : null}
                  onSelect={handleFunctionSelect}
                  onRename={handleRenameFunction}
                  onShowInHex={navigation.openHex}
                  className={panelDirection === 'vertical' ? 'border-b border-r-0' : undefined}
                />
              </Panel>
              <Separator
                aria-label="Resize function list"
                className={cn(
                  'bg-border/50 transition-colors hover:bg-primary/30',
                  panelDirection === 'vertical' ? 'h-1' : 'w-1'
                )}
              />
            </>
          )}

          <Panel id="main" minSize="20%">
            <ViewMemory value={activeInstance && keptViews(activeInstance)}>
            <Group key={activeTabId} orientation={stacked ? 'vertical' : 'horizontal'}
              onLayoutChanged={(layout, meta) => {
                if (activeTabId && meta.isUserInteraction && layout.companion) sizeCompanion(activeTabId, layout.companion);
              }}>
            <Panel id="primary" minSize="25%">
            <main aria-label={titleOf(currentView)} className="h-full relative bg-background">
              {loadError && !activeInstance && !isLoading ? (
                <div role="alert" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-4">
                  <h2 className="font-semibold">Could not open {currentFile?.name}</h2>
                  <p className="max-w-md break-words text-sm text-muted-foreground">{loadError}</p>
                  {!currentFile?.temporary && <p className="max-w-md text-center text-xs text-muted-foreground">
                    You can also continue from an older revision or the original file in a separate project.
                  </p>}
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={() => setLoadAttempt(attempt => attempt + 1)}>Retry opening</Button>
                    {!currentFile?.temporary && <>
                      <Button variant="outline" onClick={() => setHistoryOpen(true)}>Context history</Button>
                      <Button variant="outline" onClick={() => void startAgain()}>Start again from the original</Button>
                    </>}
                    <Button variant="outline" onClick={() => activeTabId && handleCloseTab(activeTabId)}>Close tab</Button>
                  </div>
                  <OfflineRecoveryLink />
                </div>
              ) : (!analysisReady || isLoading) && sessionReady && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/80">
                  <p className="text-sm text-muted-foreground">Opening this binary...</p>
                  <div className="w-64"><Progress aria-label="Opening" value={loadProgress} /></div>
                </div>
              )}
              {currentView === 'terminal' && activeInstance && (
                <RizinTerminal key={activeTabId}
                  rizin={activeInstance}
                  className="h-full w-full"
                  pendingCommand={activeTab?.command}
                  onPendingCommandConsumed={clearPendingCommand}
                  draft={activeTab?.draft}
                  onDraftConsumed={clearDraft}
                  onRestart={restartEngine}
                  onOpenScript={openScript}
                />
              )}
              {currentView === 'disasm' && disassembly}
              {currentView === 'decompiler' && decompiled}
              {currentView === 'hex' && activeInstance && <HexView key={activeTabId} addressesOf={links.addressesOf} onCursor={navigation.moveCursor} onCode={navigation.openCode} rizin={activeInstance} baseAddress={hexLayout.base} totalSize={hexLayout.size} writeMode={writeMode} discard={discardChanges} />}
              {currentView === 'strings' && <StringsView key={activeTabId} strings={strings} {...tableControls}
                state={reports?.strings} onReload={async scan => activeInstance?.reloadReport('strings', scan)} progress={activeInstance && <Reading instance={activeInstance} />} onReferences={address => navigation.seek(address, 'xrefs')} />}
              {currentView === 'graph' && flowGraph && <GraphView key={activeTabId} {...flowGraph} onSeek={address => navigation.seek(address, 'graph')} />}
              {currentView === 'xrefs' && activeInstance && <XrefsView rizin={activeInstance} revision={analysisRevision} address={currentAddress} onSeek={navigation.openCode} onBeside={navigation.openBeside} />}
              {currentView === 'explorer' && activeInstance && <Suspense fallback={<p className="p-3 text-sm">Loading Explorer…</p>}><ExplorerView projectId={activeTabId!} currentAddress={currentAddress} inspect={setMappedAddress} key={activeTabId} rizin={activeInstance} revision={analysisRevision} onPhysical={navigation.openFile} onSeek={navigation.openCode} onHex={navigation.openHex} onOpen={file => setOpening({ file })} onLibrary={file => void openLibrary(file)} onAnalyzeAgain={() => void analyzeAgain()} /></Suspense>}
              {currentView === 'flags' && activeInstance && <FlagsView key={activeTabId + viewFilter} rizin={activeInstance} revision={analysisRevision} filter={viewFilter} onSeek={navigation.openCode} onBeside={navigation.openBeside} />}
              {currentView === 'callgraph' && activeInstance && <CallGraphView key={activeTabId} rizin={activeInstance} revision={analysisRevision} address={currentAddress} onSeek={navigation.openCode} />}
              {currentView === 'scripts' && activeInstance && (
                <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading editor...</div>}>
                  <ScriptsView key={activeTabId} rizin={activeInstance} sent={activeTab?.script} onSentConsumed={clearSentScript} onRestart={restartEngine} controls={tableControls} />
                </Suspense>
              )}
              {currentView === 'imports' && activeInstance && <ImportsView key={activeTabId} imports={imports} relocations={infoPayload?.relocations} rizin={activeInstance} revision={analysisRevision}
                onLibrary={({ file, address }) => void openLibrary(file, address)} source={tableControls.source} state={reports?.imports} onReload={async () => activeInstance?.reloadReport('imports')} onNavigate={navigation.openCode} onBeside={navigation.openBeside} />}
              {currentView === 'exports' && <ExportsView key={activeTabId} exports={exports} state={reports?.exports} onReload={async () => activeInstance?.reloadReport('exports')} {...tableControls} />}
              {currentView === 'sections' && <SectionsView key={activeTabId} sections={sections} {...tableControls}
                state={activeInstance?.currentFile?.target ? undefined : reports?.sections} onReload={async () => activeInstance?.reloadReport('sections')} />}
              {currentView === 'info' && <HeaderInfoPanel key={activeTabId} info={infoPayload} fileSize={imageSize} />}
            </main>
            </Panel>
            {showCompanion && activeInstance && activeTabId && <>
              <Separator aria-label="Resize second pane" className={cn('bg-border hover:bg-primary', stacked ? 'h-1' : 'w-1')} />
              <Panel id="companion" panelRef={companionPanel} defaultSize={companionWidth} minSize="25%">
                <section aria-label="Second pane" className="flex h-full flex-col" onKeyDown={event => {
                  if (!pane || !event.altKey || !/^Arrow(Left|Right)$/.test(event.key) || historyKey(event.nativeEvent) !== 'go') return;
                  event.preventDefault();
                  event.stopPropagation();
                  navigation.stepBeside(event.key === 'ArrowLeft' ? -1 : 1);
                }}>
                  <div className="flex items-center gap-3 border-b bg-card px-3 py-1 text-xs">
                    <strong>{titleOf(companion)}</strong>
                    {(companion === 'disasm' || companion === 'decompiler') && <>
                      {pane && ([['Back in this pane', -1, ChevronLeft], ['Forward in this pane', 1, ChevronRight]] as const).map(([title, step, Icon]) =>
                        <button key={title} title={title} aria-label={title} className="disabled:opacity-30" disabled={neighbour(pane, step) === null}
                          onClick={() => navigation.stepBeside(step)}><Icon className="h-3 w-3" /></button>)}
                      {pinned && <span className="truncate font-mono">{formatAddress(pinned.address, 0)}</span>}
                      <button className="underline" onClick={() => pinned ? navigation.followMain() : navigation.openBeside(currentAddress)}>
                        {pinned ? 'Follow address' : 'Pin address'}
                      </button>
                    </>}
                    {companion === 'hex' && <button className="underline"
                      onClick={() => setCompanion(activeTabId, 'hex', activeTab?.pinnedOffset == null ? activeInstance.paneCursor : undefined)}>
                      {activeTab?.pinnedOffset == null ? 'Pin cursor' : 'Follow address'}
                    </button>}
                    <button className="ml-auto underline" onClick={() => setCompanion(activeTabId, 'none')}>Close pane</button>
                  </div>
                  <div className="min-h-0 flex-1">
                    {companion === 'terminal' && <RizinTerminal key={activeTabId} rizin={activeInstance} className="h-full w-full" onRestart={restartEngine} onOpenScript={openScript} />}
                    {companion === 'graph' && flowGraph && <GraphView key={activeTabId} {...flowGraph} onSeek={navigation.openCode} />}
                    {companion === 'disasm' && (pinned
                      ? <PinnedCode key={activeTabId} source={source} place={pinned} go={navigation.moveBeside} {...rowActions}
                        onBeside={navigation.openCode} besideTitle="Open in main view" />
                      : disassembly)}
                    {companion === 'decompiler' && (pinned
                      ? <DecompilerView key={activeTabId} rizin={activeInstance} revision={analysisRevision} address={pinned.address} jump={pinned} pinned
                        onSeek={address => navigation.moveBeside({ ...pinned, address, listing: { address } })} onBeside={navigation.openCode} />
                      : decompiled)}
                    {companion === 'comparison' && <Suspense fallback={null}>
                      <div className="grid h-full grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-auto p-3">
                        <ProjectComparison key={activeTabId} id={activeTabId} rizin={activeInstance} seek={navigation.openCode} />
                      </div>
                    </Suspense>}
                    {companion === 'hex' && (linkedOffset == null
                      ? <p className="p-3 text-xs">The file does not hold this address. Open Bytes to read the memory there.</p>
                      : <HexView key={activeTabId} rizin={activeInstance} baseAddress={0} totalSize={hexLayout.size}
                        writeMode={writeMode} linkedOffset={linkedOffset} addressesOf={links.addressesOf} onCode={navigation.openCode}
                        discard={discardChanges} />)}
                  </div>
                </section>
              </Panel>
            </>}
            </Group>
            </ViewMemory>
          </Panel>
        </Group>
      </div>

      <footer className="shrink-0 border-t border-border bg-card px-2 py-1.5 text-[10px] text-muted-foreground sm:px-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <div className="contents md:flex md:min-w-0 md:grow md:basis-0 md:flex-wrap md:items-center md:gap-x-4 md:gap-y-1">
          <EngineStatus engines={instancesRef} missing={activeInstance ? undefined : loadError ? 'Not open' : 'Loading'}
            show={handleSwitchTab} report={reportFailure} />
          {activeInstance && activeTabId && activeInstance.currentFile === currentFile &&
            <LocationBar key={activeTabId} instance={activeInstance} address={currentAddress} trail={trail ?? activeTab!.trail} names={functionNames}
              views={views} navigation={navigation} marks={marks} setBookmark={setBookmark} locate={locateText} open={openPlace}
              mappedAddress={mappedAddress} inspect={setMappedAddress} />}
          {activeInstance?.hasApplyProject && sessionReady && <RangeChoice rizin={activeInstance} revision={analysisRevision} address={currentAddress} />}
          {activeTabId && <select aria-label="Second pane" className="rounded border bg-background p-1" value={companion}
            onChange={e => setCompanion(activeTabId, e.target.value as Companion)}>
            <option value="none">Single pane</option>
            {PANES.map(id => <option key={id} value={id} disabled={id === 'comparison' && currentFile?.temporary}>Split · {titleOf(id)}</option>)}
          </select>}
          {activeInstance && activeTabId && activeInstance.currentFile === currentFile && analysisReady &&
            <LocationPath key={'path:' + activeTabId} instance={activeInstance} address={currentAddress} revision={analysisRevision} links={links} navigation={navigation} />}
          </div>
          {/* keeps its place, or each save would move the page */}
          {!currentFile?.temporary && <span role="status" className={cn(!pendingSave && 'invisible')}>Project changes pending</span>}
          {currentFile?.temporary ? <div>{currentFile.data instanceof Blob ? 'Private · read from the disk' : 'Private · memory only'}</div> : <div className="hidden md:block">RzWeb</div>}
        </div>
      </footer>

      {searchOpen && activeInstance && activeTabId && <Suspense fallback={null}>
        <WorkspaceSearch key={activeTabId} id={activeTabId} instance={activeInstance}
          address={currentAddress} functionAddress={(fn ?? findFunctionAt(currentAddress, functions))?.offset}
          initial={searchOpen === true ? undefined : searchOpen}
          close={() => setSearchOpen(false)} addressesOf={links.addressesOf} seek={navigation.openCode} showBytes={navigation.openFile} />
      </Suspense>}

      {comparison && activeInstance && activeTabId && <Suspense fallback={null}>
        <ViewMemory value={keptViews(activeInstance)}>
          <ComparisonDialog key={activeTabId} id={activeTabId} rizin={activeInstance} close={() => setComparison(false)}
            seek={navigation.openCode} openBeside={() => { setComparison(false); setCompanion(activeTabId, 'comparison'); }} />
        </ViewMemory>
      </Suspense>}

      {analysisOpen && activeInstance && activeTabId && <Suspense fallback={null}>
        <AnalysisDialog key={activeTabId} instance={activeInstance} start={handleRunPlan(activeInstance, activeTabId)}
          report={error => reportFailure(activeInstance, error)} close={() => setAnalysisOpen(false)} />
      </Suspense>}

      {inspector && activeInstance && <Suspense fallback={null}>
        <ViewMemory value={keptViews(activeInstance)}>
          <AnalysisInspector key={activeTabId} instance={activeInstance} open={inspector}
            revision={analysisRevision} address={currentAddress} close={() => setInspector(false)} />
        </ViewMemory>
      </Suspense>}

      <CommandPalette rizin={activeInstance} revision={analysisRevision} views={views}
        functions={functions} strings={strings} imports={imports} exports={exports} sections={sections} marks={marks}
        locate={locateText} open={openPlace} onSelectFunction={handleFunctionSelect} onSelectView={navigation.openView} onRunCommand={handleRunCommand}
        onString={address => {
          if (links.offsetOf(address) != null) navigation.openHex(address);
          else setMappedAddress(address64(address));
        }} commands={activeInstance?.getCommandCatalog()} onTypeCommand={typeCommand} />
      <SettingsDialog project={activeInstance && activeTab ? { rizin: activeInstance, name: activeTab.file.name } : null} />
      <ShortcutsDialog />
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Context history</DialogTitle>
            <DialogDescription>
              {activeInstance ? 'Restore creates a new revision with the saved analysis and file bytes.'
                : 'This project is not open. Fork a revision to continue from it in a separate project.'}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!activeInstance || savingProject} onClick={() => void handleSaveProject('bundle', withFiles)}>Export project</Button>
            <Button variant="outline" size="sm" disabled={!activeInstance || savingProject} onClick={() => void handleSaveProject('without-file')}>Export without file</Button>
            <Button variant="outline" size="sm" disabled={!activeInstance || savingProject || placed}
              onClick={() => void handleSaveProject('legacy')}>Export v1</Button>
            <Button variant="outline" size="sm" disabled={!activeInstance || savingProject} onClick={() => void handleSaveProject('raw')}>Export .rzdb</Button>
            <Button variant="outline" size="sm" title="Another processor, base or depth for the original file, as a new project"
              onClick={() => void openAnotherWay()}>Open in another way</Button>
          </div>
          {listedFiles.length > 0 && <label className="text-xs">
            <input type="checkbox" checked={withFiles} onChange={event => setWithFiles(event.target.checked)} /> Put the attached files into the project file.
            {' '}<span className="text-muted-foreground">Without them it only names them with their SHA-256.</span>
          </label>}
          <p className="text-xs text-muted-foreground">
            Exports use the current session. Without its file a project keeps names, notes and analysis, and opens where the same file is in the library.{' '}
            {placed ? 'v1 for older RzWeb versions cannot store where this file was loaded.' : 'Choose v1 for older RzWeb versions.'} A native .rzdb requires the matching binary.
          </p>
          {activeTabId && <ProjectNotes key={'notes:' + activeTabId} contextId={activeTabId} />}
          {activeTabId && <RevisionHistory key={activeTabId} contextId={activeTabId}
            disabled={job?.status === 'analyzing' || savingProject}
            restore={activeInstance ? handleRestoreRevision : undefined} openFork={activeInstance ? undefined : openCopy} />}
        </DialogContent>
      </Dialog>
      {sourceAt && activeInstance && activeTabId && <SourceDialog rizin={activeInstance} projectId={activeTabId} revision={analysisRevision}
        at={sourceAt} close={() => setSourceAt(null)} />}
      {opening && <OpenDialog {...opening} privately={currentFile?.temporary} onClose={() => setOpening(null)} onOpen={file => {
        openFile(file);
        if (opening.address !== undefined && tabById(file.id)) setArrival({ id: file.id, address: opening.address });
      }} />}
      {projectFiles.view}
      {reading}
      {questions[0] && <LeaveDialog key={questions[0].id} {...questions[0]} />}
    </div>
  );
}

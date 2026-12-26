import { beforeChanges, forkContext, getContext, getRevision, listRevisionMeta, recordAnalysisJob } from '@/lib/rizin/contextStore';
import { hashFile } from '@/lib/rizin/fileImport';
import { originalOf } from '@/lib/rizin/library';
import { libraryProject } from '@/lib/rizin/linkedLibraries';
import type { ProjectFile } from '../../mcp/src/projectFiles';
import { codeInstead } from '@/lib/rizin/startPlace';
import { readBeginning, startAgain as startAgainWith, type Beginning } from '@/lib/rizin/startAgain';
import { SaveRecovery } from '@/components/file/SaveRecovery';
import { LeaveDialog, type LeaveQuestion, type UnsavedTab } from '@/components/file/LeaveDialog';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { describeChanges, describeRequest, hasUnsavedWork, saveTogether } from '@/lib/rizin/closing';
import { unsavedScript } from '@/stores/scriptPanel';
import { prepareLayout } from '@/lib/graph/draw';
import { whenIdle } from '@/lib/idle';
import { emptyGraph } from '@/lib/rizin/graphs';
import { leadsTo } from '@/lib/rizin/listing';
import { locate, neighbour, noTrail, visit, type Located } from '@/lib/rizin/navigation';
import { navigate, useBlocker } from '@/lib/router';
import { useShownRow } from '@/lib/rowActions';
import { LARGE, MEDIUM, ROOMY, ROOMY_SPLIT, SHORT, SMALL } from '@/lib/screens';
import { KEYS, keyText, historyKey, type CodeCommand } from '@/lib/shortcuts';
import { askText, confirmed } from '@/lib/ask';
import { copyText } from '@/lib/copy';
import type { InspectorPart } from '@/components/views/AnalysisInspector';
import { besideFunction } from '@/components/views/functionRows';
import { AssistantAsks } from '@/components/assistant/AssistantAsks';
import { LinkQuestions } from '@/components/link/LinkQuestions';
import { LinkState } from '@/components/link/LinkState';
import { ActionBar } from '@/components/shell/ActionBar';
import { AnalysisState } from '@/components/shell/AnalysisState';
import { Band } from '@/components/shell/Band';
import { Bar } from '@/components/shell/Bar';
import { EngineNotes } from '@/components/shell/EngineNotes';
import { EngineState } from '@/components/shell/EngineState';
import { FileTabs } from '@/components/shell/FileTabs';
import { Inspector } from '@/components/shell/Inspector';
import { addressEntries, commandsOf, lastingMenus, paneEntries, settingCommands, type AddressActions, type LineActions, type Page } from '@/components/shell/menus';
import { Omnibar } from '@/components/shell/Omnibar';
import { FirstLoad, OpenFailed, OpeningNext } from '@/components/shell/Opening';
import { PaneHead } from '@/components/shell/PaneHead';
import { Places, PlaceTabs } from '@/components/shell/Places';
import { recentPlaces } from '@/components/shell/places';
import { Marks } from '@/components/shell/Marks';
import { SmallBar } from '@/components/shell/SmallBar';
import { placeOf, viewIn, type PlaceId } from '@/components/shell/smallPlaces';
import { StatusRow } from '@/components/shell/StatusRow';
import { CommandChip, Location, Selected, StatusButton, StatusLine, StatusPart } from '@/components/shell/StatusLine';
import { ViewTabs, type Part } from '@/components/shell/ViewTabs';
import { Dock } from '@/components/shell/Dock';
import { Drawer } from '@/components/shell/Drawer';
import { SaveState } from '@/components/shell/SaveState';
import { Split } from '@/components/shell/Split';
import { noteOf } from '@/lib/rizin/analysisNote';
import { useInvite, watchInvites } from '@/lib/link/invite';
import { useTheme } from '@/providers';
import { distance } from '../../mcp/src/locationPath';
import { resetLayout } from '@/stores/resetLayout';
import { viewsOf } from '@/lib/views';
import { readHighlights, type AnnotationEdit } from '../../mcp/src/annotation';
import type { WorkspaceQuery } from '../../mcp/src/workspaceSearch';
import type { AnalysisPlan } from '../../mcp/src/passes';
import { OpenDialog } from '@/components/file/OpenDialog';
import { holdsProjects, useProjectFiles } from '@/components/file/ProjectFiles';
import { Reading } from '@/components/file/Reading';
import { useWork } from '@/components/file/Work';
import { ProjectNotes } from '@/components/file/ProjectNotes';
import { ProjectExports } from '@/components/file/ProjectExports';
import { RevisionHistory } from '@/components/file/RevisionHistory';
import type { ProjectFormat } from '@/lib/rizin/projectBundle';
import { namedText, reasonOf } from '@/lib/reasons';
import { address64 } from '@/lib/rizin/mappedPage';
import { stringsByAddress } from '@/lib/rizin/operands';
import { fileLinks } from '../../mcp/src/fileLinks';
import { howToOpen } from '../../mcp/src/foreignProject';
import { asFileName, changedName } from '../../mcp/src/names';
import type { OpenFile } from '../../mcp/src/mappedPage';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import { downloadBytes, openText } from '@/lib/utils/download';
import { formatAddress } from '@/lib/utils/format';
import { tabState } from '@/lib/utils/tabState';
import { memo, useEffect, useLayoutEffect, useReducer, useRef, useState, useCallback, useMemo, Suspense, type ChangeEvent } from 'react';
import { flushSync } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import { draftAt, keepDraft, noDrafts } from '@/lib/commentDrafts';
import { followProjects, toast } from '@/lib/toast';
import { listingEngines } from '../../mcp/src/decompiler';
import { hexOf } from '../../mcp/src/elfNotes';
import { useFileStore, useRizinStore, useUIStore, useSettingsStore, useTabStore, type ActivePanel } from '@/stores';
import { tabName, type AnalysisTab, type Companion } from '@/stores/tabStore';
import { createRizinWorker, destroyRizinWorker, RizinInstance, findFunctionAt, type RizinNotice, type RzwebContext } from '@/lib/rizin';
import { useKeyboardRoom } from '@/hooks/useKeyboardRoom';
import { dropMarks, rereadNotes, useBookmarks, useEngineData, useEngineState, useFileBytes, useFrontPane, useKeptFocus, useKeyboardShortcuts, useListing, useMedia, useNavigation, useOnline, useRunning, useSourceLines, useSteady, useTabLimit, useWindowTitle, ViewMemory, type Bookmark, type Screen } from '@/hooks';
import { RangeChoice } from '@/components/views/MappedRanges';
import { SourceDialog } from '@/components/views/SourceText';
import type { SourceLine } from '../../mcp/src/sourceLines';
import { useProjectCard } from '@/hooks/useProjectCard';
import { RizinTerminal, type RizinTerminalRef } from '@/components/terminal';
import { lazyView } from '@/components/ui/lazyView';
import { ByteInspector, ByteStatus, HexView, FunctionsView, StringsView, CodeView, PinnedCode, ImportsView, ExportsView, SectionsView, HeaderInfoPanel, XrefsView, DecompilerView, FlagsView, MappedView } from '@/components/views';

const GraphView = lazyView(() => import('@/components/views/GraphView').then(m => m.GraphView));
const CallGraphView = lazyView(() => import('@/components/views/CallGraphView').then(m => m.CallGraphView));
// Code-split the script editor so CodeMirror only loads when Scripts is opened.
const WorkspaceSearch = lazyView(() => import('@/components/views/WorkspaceSearch').then(m => m.WorkspaceSearch));
const ProjectComparison = lazyView(() => import('@/components/views/ProjectComparison').then(m => m.ProjectComparison));
const ComparisonDialog = lazyView(() => import('@/components/views/ProjectComparison').then(m => m.ComparisonDialog));
const AnalysisDialog = lazyView(() => import('@/components/views/AnalysisDialog').then(m => m.AnalysisDialog));
const OnlineAnalysis = lazyView(() => import('@/components/online/OnlineAnalysis').then(m => m.OnlineAnalysis));
const SendDialog = lazyView(() => import('@/components/online/SendDialog').then(m => m.SendDialog));
const ShareDialog = lazyView(() => import('@/components/online/ShareDialog').then(m => m.ShareDialog));
const LinkDialog = lazyView(() => import('@/components/link/LinkDialog').then(m => m.LinkDialog));
const AnalysisInspector = lazyView(() => import('@/components/views/AnalysisInspector').then(m => m.AnalysisInspector));
const FormatsDialog = lazyView(() => import('@/components/file/FormatsDialog').then(m => m.FormatsDialog));
const FormatReader = lazyView(() => import('@/components/views/FormatReader').then(m => m.FormatReader));
const FindDebugFile = lazyView(() => import('@/components/views/FindDebugFile').then(m => m.FindDebugFile));
const EngineLogDialog = lazyView(() => import('@/components/shell/EngineLogDialog').then(m => m.EngineLogDialog));
const TypeWorkspace = lazyView(() => import('@/components/views/TypeWorkspace').then(m => m.TypeWorkspace));
const ExplorerView = lazyView(() => import('@/components/views/ExplorerView').then(m => m.ExplorerView));
const AssistantView = lazyView(() => import('@/components/assistant/AssistantView').then(m => m.AssistantView));
const ScriptsView = lazyView(() => import('@/components/views/ScriptsView').then((m) => m.ScriptsView));
import { Button, Dialog, DialogPanel, Sheet } from '@/components/ui';
import { NoticePlace } from '@/components/ui/Notices';
import { SettingsDialog } from '@/components/ui/SettingsDialog';
import { ShortcutsDialog } from '@/components/ui/ShortcutsDialog';
import { ProblemDialog } from '@/components/ui/ProblemReport';
import { enter, finderOf, findIn, waiting } from '@/lib/panes';
import { cn } from '@/lib/utils';
import { useFileTaking } from '@/hooks/useFileTaking';
import type { RzBinInfo, RzFunction, RzString, RzImport, RzExport, RzSection } from '@/types/rizin';

// they are always there, and closed most of the time.
const Settings = memo(SettingsDialog);
const Shortcuts = memo(ShortcutsDialog);

type TabRuntime = {
  instance: RizinInstance;
  ready: boolean;
  // its tab has been on screen since it started.
  shown?: true;
  promise: Promise<void>;
  // where a new engine stood, until the page looked whether the memory has something there.
  start?: Address;
  // the last save, kept here because the store can be locked when the question about it comes up.
  head: string | null;
  savedAt?: number;
};

const SAVE_LIMIT_MS = 5000;
const MOST_COPIED = 1 << 20;
const nothingTyped = noDrafts();
const keptViews = tabState(() => new Map<string, unknown>());
const NO_GRAPH = emptyGraph();
const NOWHERE: readonly number[] = [];
const NOTHING_READ = { functions: [] as RzFunction[], strings: [] as RzString[], imports: [] as RzImport[], exports: [] as RzExport[], info: null as Record<string, unknown> | null };
// the notes that were closed.
const readNotes = new WeakMap<RizinInstance, ReadonlySet<string>>();

// what the page shows of its engine.
const stateOf = (instance: RizinInstance | null) => ({
  writeMode: !!instance?.isWriteMode, changes: instance ? describeChanges(instance) : '', pendingSave: !!instance?.pendingSave,
  analyzing: instance?.job?.status === 'analyzing', fresh: instance?.analysisState === 'new', size: instance?.imageSize, head: instance?.head,
});

const linksOf = (info: Record<string, unknown> | null | undefined, imageSize: number, raw: boolean) =>
  fileLinks((info?.maps ?? []) as unknown[], (info?.files ?? []) as OpenFile[], imageSize, raw);

const tabById = (id: string) => useTabStore.getState().tabs.find(tab => tab.id === id);
const nameOf = (id: string) => { const tab = tabById(id); return tab ? tabName(tab) : ''; };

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
    id, name: nameOf(id), reason: instance.failure ? 'Rizin stopped.' : failed ? unsaved : working,
    project: { savedAt, saved: head != null, temporary: !!instance.temporary },
  };
}

export default function AnalysisPage() {

  const { clearCurrentFile, currentFile: launchedFile } = useFileStore();
  const { tabs, sizeCompanion, setCompanion, activeTabId, openTab, closeTab, setActiveTab, updateTab, replaceProject, reset: resetTabs } = useTabStore();
  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const currentFile = activeTab?.file ?? null;
  useWindowTitle(currentFile?.name, currentFile?.temporary);
  const { isLoading, setLoading, loadPhase, loaded, setLoadPhase, error: loadError, setError } = useRizinStore();
  const { currentAddress, asked, seeks, currentView, viewFilter } = useUIStore(useShallow(state => ({
    currentAddress: state.currentAddress, asked: state.listing, seeks: state.seeks, currentView: state.currentView, viewFilter: state.viewFilter,
  })));
  const { setSettingsDialogOpen, setShortcutsDialogOpen, openPalette, closePalette } = useUIStore.getState();
  const { ioCache, maxOutputSizeMb, theme, density, setTheme, setDensity, sidebarOpen, inspectorOpen, drawerOpen, marksOpen, docks, toggleSidebar, setInspectorOpen, setDrawerOpen, toggleMarks, setDock } = useSettingsStore();
  const { resolvedThemeId } = useTheme();
  // a phone held sideways has no height to share.
  const stacked = useMedia('(max-width: 599px), (orientation: portrait)');
  // without room beside the view, the docks lie over it.
  const functionsBeside = useMedia(MEDIUM);
  const inspectorBeside = useMedia(LARGE);
  const roomy = useMedia(ROOMY);
  const roomySplit = useMedia(ROOMY_SPLIT);
  // one view at a time, with the places at the lower edge. without height for these, every view has a tab.
  const small = useMedia(SMALL);
  const shownRow = useShownRow();
  const short = useMedia(SHORT);
  useKeyboardRoom();
  const [over, setOver] = useState<'functions' | 'inspector' | null>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const lastViews = useRef<Partial<Record<PlaceId, ActivePanel>>>({});
  // every tab has an engine of its own.
  const maxTabs = useTabLimit();
  const atTabLimit = tabs.length >= maxTabs;

  const [mappedAddress, setMappedAddress] = useState<string | null>(null);
  const [attached, setAttached] = useState<{ id: string; instance: RizinInstance } | null>(null);
  // a tab that was just selected never sees the engine of the previous one.
  const activeInstance = attached && attached.id === activeTabId ? attached.instance : null;
  // a terminal stays for the one render before the engine of the new tab is attached.
  const terminalStays = attached !== null;
  const [analysisReady, setAnalysisReady] = useState(false);
  const [beginning, setBeginning] = useState<{ id: string; entry: TabRuntime; start: Address } | null>(null);
  const [analysisRevision, setAnalysisRevision] = useState(0);
  const [alerts, setAlerts] = useState<RizinNotice[]>([]);
  const [searchOpen, setSearchOpen] = useState<boolean | WorkspaceQuery>(false);
  const [comparison, setComparison] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  // the analysis dialog, with the row and the part that it was opened for.
  const [inspector, setInspector] = useState<{ address?: Address; part?: InspectorPart } | null>(null);
  const [declaring, setDeclaring] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [readingFormat, setReadingFormat] = useState(false);
  const [formatsOpen, setFormatsOpen] = useState(false);
  const [problemOpen, setProblemOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const invited = useInvite(({ invite }) => !!invite);
  // for what is no state of the page: a byte without an address, the time of a save, a closed note.
  const [, renew] = useReducer((count: number) => count + 1, 0);
  const { runs, during } = useRunning<'saving' | 'exporting' | 'snapshot' | 'locking'>();
  const { writeMode, changes, pendingSave, analyzing, fresh, size: loadedSize } = useEngineState(activeInstance, stateOf);
  // the running analysis, or what is wrong with the last one, has to be readable in the status line.
  const { noted } = useEngineState(activeInstance, rz => ({ noted: !!rz && (rz.job?.status === 'analyzing' || noteOf(rz, !!activeTab?.stopped) !== null) }));
  const savingProject = runs(activeInstance, 'saving');
  const exportingBinary = runs(activeInstance, 'exporting');
  const snapshotting = runs(activeInstance, 'snapshot');
  const locking = runs(activeInstance, 'locking');
  const { run: readFirst, view: reading } = useWork('Saving project');
  const [opening, setOpening] = useState<{ file: File; source?: RzwebContext; beginning?: Beginning; address?: Address } | null>(null);
  // where a tab goes once its engine is ready.
  const [arrival, setArrival] = useState<{ id: string; address: Address } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [sessionReady, setSessionReady] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [questions, setQuestions] = useState<LeaveQuestion[]>([]);
  const debugInput = useRef<HTMLInputElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const fileTabs = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const drawerRef = useRef<RizinTerminalRef>(null);
  const drawerAsked = useRef(false);
  const instancesRef = useRef(new Map<string, TabRuntime>());
  const leavingRef = useRef(new Set<string>());

  // so the first graph waits for no worker.
  useEffect(() => whenIdle(prepareLayout), []);
  useEffect(watchInvites, []);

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
      setError(null);
      const workspace = useTabStore.getState();
      for (const { id, file } of workspace.tabs) if (file.temporary) workspace.closeTab(id);
    };
  }, [setError]);

  const { functions, strings, imports, exports, info: infoPayload } = useMemo(() => {
    void analysisRevision;
    const read = analysisReady && activeInstance?.analysis;
    return read ? read as unknown as typeof NOTHING_READ : NOTHING_READ;
  }, [activeInstance, analysisReady, analysisRevision]);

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

  const companion = small ? 'none' : activeTab?.companion ?? 'none';
  const pane = activeTab?.pane;
  const pinned = pane?.places[pane.index];
  // two terminals would be the same one, and two assistants too.
  const showCompanion = (companion === 'terminal' ? terminalStays : !!activeInstance) && companion !== 'none' && !((companion === 'terminal' || companion === 'assistant') && currentView === companion);
  const imageSize = loadedSize ?? currentFile?.size ?? 0;
  const fileBytes = useFileBytes(currentFile);
  const rawTarget = Boolean(activeInstance?.currentFile?.target);
  const links = useMemo(() => linksOf(infoPayload, imageSize, rawTarget), [infoPayload, imageSize, rawTarget]);
  useProjectCard({
    id: currentFile?.temporary ? undefined : currentFile?.id, sections, functions, strings, offsetOf: links.offsetOf, info: infoPayload,
    bytes: analysisReady && activeInstance?.currentFile === currentFile ? fileBytes : null,
  });
  const linkedOffset = activeTab?.pinnedOffset ?? links.offsetOf(currentAddress);
  const bigEndian = activeInstance?.currentFile?.target?.bigEndian ?? (infoPayload?.binaryInfo as Partial<RzBinInfo> | undefined)?.endian === 'BE';
  // the byte in the second pane, until what it follows moves.
  const [besideByte, setBesideByte] = useState({ by: '', offset: 0 });
  const besideBy = activeTabId + ':' + linkedOffset;
  const {
    pane: secondRef, front, beside, address: here, setFront,
  } = useFrontPane(currentAddress, companion === 'hex' && linkedOffset !== null ? links.addressesOf(besideByte.by === besideBy ? besideByte.offset : linkedOffset)[0] ?? null
    : companion === 'disasm' || companion === 'decompiler' ? pinned?.address ?? null : null);
  useKeptFocus(mainRef, currentView);
  // what told of the opening had the keyboard.
  const opened = analysisReady && !isLoading;
  useEffect(() => { if (opened && mainRef.current && document.activeElement === document.body) return enter(mainRef.current); }, [opened, activeTabId]);
  useKeptFocus(secondRef, showCompanion ? companion : '', mainRef);
  // the hex view that keys, menus and the inspector mean. its byte can have no address.
  const bytePane = front && showCompanion && companion === 'hex' && linkedOffset !== null ? 'second' : !beside && currentView === 'hex' ? 'main' : null;
  const byteCursor = () => activeInstance?.[bytePane === 'second' ? 'paneCursor' : 'hexCursor'] ?? 0;
  const reports = activeInstance?.analysis?.reports;
  const headers = {
    state: activeInstance?.currentFile?.target ? undefined : reports?.sections,
    onReload: async () => activeInstance?.reloadReport('sections'),
  };

  const known = !/unavailable|failed/.test(reports?.functions?.status ?? '');
  const source = useMemo(() => ({
    rizin: activeInstance, revision: analysisRevision, ready: !!activeInstance?.analysis && analysisReady, functions, known,
  }), [activeInstance, analysisRevision, analysisReady, functions, known]);
  const code = useListing(source, currentView, currentAddress, asked,
    currentView === 'disasm' || (companion === 'disasm' && !pinned), currentView === 'graph' || companion === 'graph');
  const { fn, target } = code;
  // what is only a guess stands in the lists of strings alone.
  const texts = useMemo(() => strings.filter(row => !row.guess), [strings]);
  const ranked = useMemo(() => [...texts, ...strings.filter(row => row.guess)], [texts, strings]);
  const functionsByStart = useMemo(() => new Map(functions.map(fn => [addressValue(fn.offset)!, fn])), [functions]);
  const functionNames = useMemo(() => new Map(functions.map(({ offset, name }) => [addressValue(offset)!, name])), [functions]);
  const stringTexts = useMemo(() => stringsByAddress(texts), [texts]);
  const highlights = useEngineData(activeInstance, 'highlights', analysisRevision,
    async rz => readHighlights(await rz.executeCommand('ecHj')), [currentView, companion].some(view => view === 'disasm' || view === 'graph')).value;
  const sourceLines = useSourceLines(activeInstance, activeTabId, analysisRevision, currentView === 'disasm' || companion === 'disasm');
  const [sourceAt, setSourceAt] = useState<SourceLine | null>(null);
  const listedFiles = useEngineData(activeInstance, 'files', analysisRevision, rz => rz.projectFiles(), historyOpen).value ?? [];

  // what is on screen when slower work ends.
  const shown = useRef<Screen>(null!);
  shown.current = { instance: activeInstance, target, lines: code.lines, functions, links };

  const succeeded = useCallback((instance: RizinInstance, message: string, notice?: string) => {
    const [id = ''] = [...instancesRef.current].find(([, entry]) => entry.instance === instance) ?? [];
    toast.success(shown.current.instance === instance ? message : message + ' in ' + nameOf(id), { id: notice });
  }, []);

  // an engine that was ended on purpose has nothing to report.
  const reportFailure = useCallback((instance: RizinInstance, error: unknown) => {
    if (!instance.failure && [...instancesRef.current.values()].some(entry => entry.instance === instance)) {
      toast.error(reasonOf(error));
    }
  }, []);

  const navigation = useNavigation(activeTabId, activeInstance, shown, reportFailure);
  const trail = navigation.trail();
  const { marks, setBookmark } = useBookmarks(currentFile?.id ?? null, activeInstance, analysisRevision);
  const named = useMemo(() => ({ sections, functions, strings: texts, bookmarks: marks, offsetOf: links.offsetOf }), [sections, functions, texts, marks, links]);
  const locateText = useCallback((text: string) => locate(activeInstance!, text, functions, links, imageSize),
    [activeInstance, functions, links, imageSize]);
  const openPlace = useCallback((place: Located) => {
    if ('shared' in place) return setSearchOpen({ mode: 'records', search: { domain: 'symbols', query: place.shared, exact: true, caseSensitive: true } });
    navigation.open(place);
  }, [navigation]);

  const analyze = useCallback((instance: RizinInstance) => {
    return instance.startAnalysis().then(() => undefined, error => reportFailure(instance, error));
  }, [reportFailure]);

  // once: a restarted engine and a copy do not run them again.
  const runStarting = useCallback((id: string) => {
    const file = tabById(id)?.file;
    if (!file?.starting) return;
    replaceProject(id, { ...file, starting: undefined });
    updateTab(id, { starting: file.starting });
  }, [updateTab, replaceProject]);

  // the engine answers nothing else while it analyzes, so the page shows its code first.
  const listed = analysisReady && !code.loading;
  useEffect(() => {
    if (!beginning) return;
    const { id, entry, start } = beginning;
    if (activeInstance === entry.instance && !listed) return;
    setBeginning(null);
    const wanted = instancesRef.current.get(id) === entry && !tabById(id)?.stopped;
    // analysis makes a function where the engine stands, so it only moves afterwards.
    void (wanted ? analyze(entry.instance) : Promise.resolve()).then(() => {
      entry.start = start;
      if (wanted) runStarting(id);
      renew();
    });
  }, [beginning, activeInstance, listed, analyze, runStarting]);

  useEffect(() => {
    const entry = activeTabId && instancesRef.current.get(activeTabId);
    if (!entry || entry.instance !== activeInstance || entry.start === undefined) return;
    const { start } = entry;
    const info = entry.instance.analysis?.info as Record<string, unknown> | null | undefined;
    entry.start = undefined;
    if (address64(currentAddress) !== address64(start)) return;
    const place = codeInstead(start, (info?.maps ?? []) as unknown[], (entry.instance.analysis?.functions ?? []) as RzFunction[]);
    if (place !== null) navigation.seek(place, undefined, '', true);
  });

  // each engine is followed as long as it runs, also behind another tab.
  const watch = useCallback((entry: TabRuntime) => {
    const { instance } = entry;
    const owner = () => useTabStore.getState().tabs.find(({ id }) => instancesRef.current.get(id) === entry);
    instance.onJob(({ status, phase, message }) => {
      const tab = status === 'idle' && phase === 'idle' && owner();
      if (tab) toast.success(tab.id === useTabStore.getState().activeTabId ? message : tabName(tab) + ': ' + message);
    });
    instance.onStateChanged(() => {
      if (entry.ready && instance.head !== entry.head) entry.savedAt = Date.now();
      entry.head = instance.head;
      const workspace = useTabStore.getState();
      const tab = owner();
      if (!tab) return;
      const phase = !instance.failure && instance.job?.status === 'analyzing' ? instance.job.phase : undefined;
      if (phase !== tab.phase) workspace.updateTab(tab.id, { phase });
      const unsaved = instance.pendingSave && !instance.temporary;
      if (unsaved !== !!tab.unsaved) workspace.updateTab(tab.id, { unsaved });
      const failed = instance.failure ?? (instance.job?.status === 'failed' ? instance.job : null);
      const trouble = !failed ? undefined : instance.failure ? 'Rizin stopped' : 'Analysis failed';
      if (trouble !== tab.trouble) {
        workspace.updateTab(tab.id, { trouble });
        if (failed && tab.id !== workspace.activeTabId) toast.error(`${trouble} in ${tabName(tab)}: ${failed.message}`, { id: 'trouble-' + tab.id, project: tab.id });
      }
      if (instance.failure && instance.job?.status === 'analyzing') {
        workspace.updateTab(tab.id, { stopped: true });
        recordInterrupted(tab.id, instance);
      }
    });
  }, []);

  // the status line says it in the tab itself.
  useEffect(() => { if (activeTabId) toast.dismiss('trouble-' + activeTabId); }, [activeTabId]);
  useLayoutEffect(() => followProjects(activeTabId, tabs.map(({ id }) => id)), [activeTabId, tabs]);
  useLayoutEffect(() => () => followProjects(null, []), []);

  // follows the shown engine before its next event can arrive.
  useLayoutEffect(() => {
    if (!activeInstance) {
      setAlerts([]);
      return;
    }

    setAlerts(activeInstance.allNotices);

    const unsubscribeAnalysis = activeInstance.onAnalysisChanged(() => {
      setAnalysisReady(true);
      setAnalysisRevision(activeInstance.revision);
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
      if (!activeInstance.failure) return;
      const id = useTabStore.getState().activeTabId;
      const owner = id && instancesRef.current.get(id);
      if (!owner || owner.instance !== activeInstance) return;
      navigation.leave();
      instancesRef.current.delete(id);
      setAnalysisReady(false);
      setAttached(null);
      setLoading(false);
      const message = tabById(id)?.file.temporary
        ? 'Reopening starts again with the original bytes. Private edits were in memory.'
        : 'Retry to open the last saved version. Unsaved changes may have been lost.';
      setError('Rizin stopped. ' + message + ' ' + activeInstance.failure.message);
    });

    return () => {
      unsubscribeAnalysis();
      unsubscribeNotice();
      unsubscribeState();
    };
  }, [activeInstance, navigation, setError, setLoading]);

  useEffect(() => {
    if (!currentFile) return;
    setAttached(null);
    setMappedAddress(null);
    setInspector(null);
    setDeclaring(false);
    setLogOpen(false);
    setReadingFormat(false);
    setOver(null);
    setStatusOpen(false);
    setComparison(false);
    setAnalysisOpen(false);
    setSearchOpen(false);
    setHistoryOpen(false);
    setLinkOpen(false);
    setExporting(false);
    setSourceAt(null);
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
        setLoadPhase(entry ? 'opening' : 'initializing');
      }

      try {
        if (!entry) {
          const worker = await createRizinWorker({
            signal: loadingWorker.signal,
            onProgress: (phase, loaded) => { if (!cancelled && phase !== 'error') setLoadPhase(phase, loaded); },
          });
          if (cancelled) {
            destroyRizinWorker(worker);
            return;
          }
          const rz = new RizinInstance(worker);
          if (!cancelled) setLoadPhase('opening');
          const promise = rz.open(file, {
            ioCache,
            analysisDepth: file.analysisDepth,
            writeMode: useSettingsStore.getState().openWritable,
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
            renew();
          }).catch(() => undefined);
          // anything that was analyzed or edited before stays as it was saved.
          const fresh = rz.analysisState === 'new';
          if (fresh && rz.analyzed.wanted) setBeginning({ id: tabId, entry: opened, start: rz.getCurrentAddress() });
          else if (fresh) {
            opened.start = rz.getCurrentAddress();
            runStarting(tabId);
          }
          if (!cancelled) {
            toast.success(fresh ? 'Binary opened' : 'Project restored');
          }
        } else if (entry.instance.failure) {
          throw new Error('The engine stopped while this tab was inactive. Retry to open the file again. Changes that were not saved may be lost.');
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
          setError(reasonOf(error));
          setLoading(false);
        }
        return;
      }

      if (cancelled) return;
      const rz = entry.instance;
      setLoading(false);
      setLoadPhase('ready');
      setAttached({ id: tabId, instance: rz });
      setAnalysisReady(true);
      setAnalysisRevision(rz.revision);
      setSessionReady(true);

      navigation.arrive(rz, linksOf(rz.analysis?.info as Record<string, unknown> | null, rz.imageSize, Boolean(rz.currentFile?.target)), !entry.shown);
      entry.shown = true;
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
    const key = 'leave ' + ids.join();
    ids.forEach(id => leaving.add(id));
    if (secret.length && !await confirmed(secret.length === 1
      ? 'Close private tab and discard its contents?'
      : 'Close private tabs and discard their contents?', {
      accept: 'Discard', danger: true, text: 'Nothing of it was stored. Cancel to export a copy first.',
    })) {
      ids.forEach(id => leaving.delete(id));
      return false;
    }
    const scripts = open.flatMap(({ id, entry: { instance } }) => {
      const script = !instance.temporary && unsavedScript(instance);
      return script ? [{ id, name: nameOf(id), reason: `The script “${script}” has unsaved text. The project itself is saved first.` }] : [];
    });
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
      if (unsaved.length) toast.loading('Saving ' + unsaved.map(({ id }) => nameOf(id)).join(', ') + '…', { id: key });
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
          void dropMarks(id);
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

  const held = useBlocker(useCallback(() => [...instancesRef.current.values()].some(({ ready, instance }) =>
    ready && (instance.temporary || hasUnsavedWork(instance) || unsavedScript(instance))), []));
  // each way out is a question of its own, also when the next one comes before the page has drawn the end of the last.
  useEffect(() => {
    if (!held) return;
    void leave([...instancesRef.current.keys()]).then(left => {
      if (left) held.proceed();
      else held.reset();
    });
  }, [held, leave]);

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
    if (target?.linear === false && target.address === addressValue(fcn.offset)) activeInstance?.renew();
    navigation.openFunction(fcn.offset);
  }, [activeInstance, navigation, target]);
  // any analysis ends what these notices say.
  const warnings = alerts.filter(({ code }) => code === 'auto-analysis-disabled' ? fresh : code !== 'large-binary' || fresh || analyzing);
  const tableControls = useMemo(() => ({
    imageSize, source: async () => ({ project: await activeInstance!.exportedProject() }),
    onNavigate: navigation.openCode, onBeside: navigation.openBeside, onFile: navigation.openFile,
  }), [imageSize, activeInstance, navigation]);

  // the engine reports the change to every open view.
  const annotate = useCallback(async (edit: AnnotationEdit, message: string) => {
    if (!activeInstance) return;
    const { changed } = await activeInstance.editAnnotation(edit);
    if (changed) succeeded(activeInstance, message);
  }, [activeInstance, succeeded]);
  const handleRenameFunction = useCallback((address: Address, value: string) =>
    annotate({ kind: 'function', address, value }, 'Function renamed'), [annotate]);
  const handleSetComment = useCallback((address: Address, value: string) =>
    annotate({ kind: 'comment', address, value }, value ? 'Comment set' : 'Comment removed'), [annotate]);

  const handleHighlight = useCallback((address: Address, value: string) =>
    void annotate({ kind: 'highlight', address, value }, value ? 'Highlight set' : 'Highlight removed')
      .catch(error => reportFailure(activeInstance!, error)), [annotate, activeInstance, reportFailure]);

  const showDrawer = drawerOpen && !small && terminalStays && currentView !== 'terminal' && companion !== 'terminal';
  const handleRunCommand = useCallback((command: string) => {
    if (activeTabId) updateTab(activeTabId, { command });
    if (!showDrawer) navigation.openView('terminal');
  }, [activeTabId, updateTab, navigation, showDrawer]);

  const clearPendingCommand = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { command: undefined });
  }, [activeTabId, updateTab]);

  const clearStarting = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { starting: undefined });
  }, [activeTabId, updateTab]);
  // only the terminal runs them, so it comes into view.
  const toStart = !!activeTab?.starting && !!activeInstance;
  useEffect(() => {
    if (toStart && !showDrawer && currentView !== 'terminal' && companion !== 'terminal') navigation.openView('terminal');
  }, [toStart, showDrawer, currentView, companion, navigation]);

  const explore = (wanted: AnalysisTab['explore']) => {
    if (activeTabId) updateTab(activeTabId, { explore: wanted });
    navigation.openView('explorer');
  };
  // what is selected, or else the instruction at the cursor.
  const copyBytes = async () => {
    if (!activeInstance) return;
    const range = activeInstance.selected ?? (bytePane ? { from: byteCursor(), to: byteCursor() + 1 } : null);
    if (range && range.to - range.from > MOST_COPIED) throw new Error('Up to 1 MiB can be copied at once.');
    const bytes = range ? hexOf(await activeInstance.readFileSlice(range.from, range.to - range.from))
      : String((await activeInstance.describeInstruction(here))?.record?.bytes ?? '');
    if (bytes) await copyText(bytes.replace(/..(?!$)/g, '$& '));
    else toast.info('There is no instruction at ' + addressText);
  };
  const typeCommand = (draft: string) => {
    if (activeTabId) updateTab(activeTabId, { draft });
    if (!showDrawer) navigation.openView('terminal');
  };
  const exploreTaken = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { explore: undefined });
  }, [activeTabId, updateTab]);
  const clearDraft = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { draft: undefined });
  }, [activeTabId, updateTab]);

  const openScript = (text: string) => {
    if (activeTabId) updateTab(activeTabId, { script: text });
    navigation.openView('scripts');
  };
  const clearQuestion = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { question: undefined });
  }, [activeTabId, updateTab]);
  const clearSentScript = useCallback(() => {
    if (activeTabId) updateTab(activeTabId, { script: undefined });
  }, [activeTabId, updateTab]);

  const handleSaveProject = useCallback(async (format: ProjectFormat = 'bundle', attached = !!currentFile?.temporary) => {
    if (!activeInstance || !currentFile) return;
    const save = async (fileHash?: string) => {
      const { data, lost, inRizin } = await activeInstance.packProject(format, attached, fileHash, !!currentFile.text);
      const baseName = asFileName(currentFile.name) || 'rzweb-project';
      const extension = { bundle: 'rzwebprj', 'without-file': 'without-file.rzwebprj', legacy: 'v1.rzwebprj', raw: 'rzdb', 'raw-0.9': 'rizin-0.9.rzdb' }[format];
      const file = `${baseName}.${extension}`;
      downloadBytes(data, file);
      const steps = inRizin && howToOpen(file, inRizin, `Save binary gives ${inRizin.binary} with the bytes of this project.`);
      if (lost?.length) toast.warning('Project download started. The older format leaves out', { description: [...lost, steps].filter(Boolean).join('\n'), duration: Infinity });
      else if (steps) toast.success('Project download started', { description: steps, duration: Infinity });
      else toast.success('Project download started');
    };
    try {
      // a large private file was not hashed when it was opened.
      const { data: file } = currentFile;
      await during(activeInstance, 'saving', () => format.startsWith('raw') || activeInstance.fileHash || !(file instanceof File) ? save()
        : readFirst('Reading ' + file.name, async (signal, report) =>
          save(await hashFile(file, { signal, onProgress: done => report(done, file.size) }))));
    } catch (error) {
      toast.error(reasonOf(error));
    }
  }, [activeInstance, currentFile, during, readFirst]);

  const handleToggleWriteMode = useCallback(async () => {
    if (!activeInstance) return;
    try {
      const next = await during(activeInstance, 'locking', () => activeInstance.setWriteMode(!writeMode));
      succeeded(activeInstance, next ? 'Editing unlocked' : 'Editing locked');
    } catch (error) {
      reportFailure(activeInstance, error);
    }
  }, [activeInstance, writeMode, succeeded, reportFailure, during]);

  const text = currentFile?.text;
  const handleExportBinary = useCallback(async (asText = false) => {
    if (!activeInstance) return;
    try {
      const { data, name } = await during(activeInstance, 'exporting', () => activeInstance.exportBinary(asText ? text : undefined));
      downloadBytes(data, changedName(name || 'binary', !!text && !asText));
      toast.success(asText ? 'Download requested' : 'Binary download requested');
    } catch (error) {
      toast.error(reasonOf(error));
    }
  }, [activeInstance, during, text]);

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
    activeInstance.renew();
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
      toast.error(reasonOf(error));
    }
  };

  const handleCloseTab = useCallback(async (id: string) => {
    if (!await leave([id])) return;
    flushSync(() => closeTab(id));
    if (!useTabStore.getState().tabs.length) navigate('/');
    // the button that had the focus is gone.
    fileTabs.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
  }, [leave, closeTab]);

  const roomForTab = useCallback(() => {
    if (atTabLimit) toast.error(`Up to ${maxTabs} binaries can be open at once. Close one first.`);
    return !atTabLimit;
  }, [atTabLimit, maxTabs]);
  const handleAddBinary = useCallback(() => { if (roomForTab()) addInputRef.current?.click(); }, [roomForTab]);
  const given = useRef<File>(undefined);
  const take = async (file: File) => {
    given.current = file;
    try {
      const projects = await holdsProjects(file);
      if (given.current !== file) return;
      if (projects) void projectFiles.read(file);
      else if (roomForTab()) setOpening({ file });
    } catch (error) {
      toast.error(reasonOf(error));
    }
  };
  // a browser would leave the page and every open tab for it.
  useFileTaking(file => void take(file));

  const handleAddFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void take(file);
  };

  const openAnotherWay = async () => {
    try {
      if (currentFile?.temporary && currentFile.data) {
        const { data, name } = currentFile;
        setOpening({ file: data instanceof File ? data : new File([data as Uint8Array<ArrayBuffer>], name) });
        return;
      }
      const source = activeTabId ? await getContext(activeTabId) : undefined;
      if (!source) throw new Error('This saved project no longer exists.');
      const beginning = activeInstance ? await readBeginning(activeInstance, marks) : undefined;
      if (useTabStore.getState().activeTabId !== activeTabId) return;
      setOpening({ source, beginning, file: await originalOf(source) });
      setHistoryOpen(false);
    } catch (error) {
      toast.error(reasonOf(error));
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
  }, [leave, resetTabs]);

  const handleSnapshot = useCallback(async () => {
    if (!activeInstance) return;
    try {
      const ok = await during(activeInstance, 'snapshot', () => activeInstance.checkpoint());
      if (ok) succeeded(activeInstance, 'Snapshot saved', 'snapshot');
      else toast.error('Snapshot failed', { id: 'snapshot' });
    } catch (error) {
      toast.error(reasonOf(error));
    }
  }, [activeInstance, succeeded, during]);

  const handleRestoreRevision = useCallback(async (revisionId: string, database: Uint8Array) => {
    if (!activeInstance || !activeTabId || useTabStore.getState().activeTabId !== activeTabId)
      throw new Error('The selected project is no longer active.');
    await activeInstance.importProject(database, revisionId);
    activeInstance.renew();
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
      toast.error(reasonOf(error));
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
    if (!activeTabId || !owner || owner.instance !== activeInstance) return;
    void dropMarks(activeTabId);
    reopen(activeTabId, owner);
  };

  // a private tab has no snapshot and starts again from its file.
  const discardChanges = async () => {
    if (!activeInstance || !activeTabId) return;
    if (activeInstance.temporary) {
      if (await confirmed('Open the original file again?', { accept: 'Discard changes', danger: true, text: 'Your changes in this private tab will be lost.' })) reloadSaved();
      return;
    }
    const last = beforeChanges(await listRevisionMeta(activeTabId));
    const saved = last && await getRevision(last.id);
    if (!saved) throw new Error('This project has no snapshot to go back to.');
    const state = saved.reason === 'open' ? 'initial project' : saved.reason === 'analysis' ? 'analysis' : 'snapshot';
    if (!await confirmed(`Go back to the ${state} of ${new Date(saved.createdAt).toLocaleString()}?`, {
      accept: 'Go back', text: 'Bytes, names, comments and analysis return to that state. The current state stays in the project history.',
    })) return;
    if (!await activeInstance.flush()) throw new Error(activeInstance.saveIssue?.message ?? 'The current state could not be saved first.');
    await handleRestoreRevision(saved.id, saved.rzdb);
  };

  const [findingDebug, setFindingDebug] = useState(false);
  const [serverDialog, setServerDialog] = useState<'analysis' | 'send' | 'share' | null>(null);
  const takenOnline = (instance: RizinInstance) => () => {
    if (activeTabId) updateTab(activeTabId, { stopped: undefined });
    instance.renew();
    succeeded(instance, 'Analysis taken over');
  };

  const handleCancelJob = useCallback(() => {
    if (activeInstance) void activeInstance.cancelAnalysis().catch(error => reportFailure(activeInstance, error));
  }, [activeInstance, reportFailure]);

  const handleStartAnalysis = useCallback(() => {
    if (!activeInstance || !activeTabId) return;
    updateTab(activeTabId, { stopped: undefined });
    void analyze(activeInstance);
  }, [activeInstance, activeTabId, updateTab, analyze]);
  const handleRunPlan = (instance: RizinInstance, id: string) => (plan: AnalysisPlan) => {
    updateTab(id, { stopped: undefined });
    return instance.startAnalysis(plan);
  };

  const placed = currentFile?.target || activeInstance?.loadBase ? 'The older format cannot store where this file was loaded.'
    : currentFile?.options ? 'The older format cannot store the options that this file was opened with.' : undefined;

  const onRow = useSteady({
    menu: (address: Address, row?: LineActions) => addressEntries(actionsAt(address), undefined, row),
    onComment: handleSetComment, onHighlight: handleHighlight,
    onRead: (address: Address, length: number) => activeInstance!.readMemory(formatAddress(address), length),
    onRetry: () => activeInstance!.renew(),
    onXrefs: (address: Address) => navigation.seek(address, 'xrefs'),
    onFlags: (address: Address) => navigation.seek(address, 'flags', formatAddress(address, 0)),
  });
  const rowActions = { functions: functionsByStart, names: functionNames, strings: stringTexts, highlights, drafts: activeTab?.comments ?? nothingTyped, ...onRow };
  const written = { sourceLines: currentFile?.target ? undefined : sourceLines, onSource: setSourceAt };
  const disassembly = <CodeView key={activeTabId} code={code} address={currentAddress} jump={seeks} keepAs="Disasm" {...rowActions}
    onSelect={navigation.select} onNavigate={navigation.openCode} onBeside={navigation.openBeside}
    onPage={navigation.openPage} onInspect={() => setInspector({})} {...written} />;
  const graphs = { ...rowActions, onListing: navigation.openCode, onBeside: navigation.openBeside };
  const flowGraph = activeInstance && {
    ...graphs, rizin: activeInstance, graph: code.graph.value ?? NO_GRAPH, owner: target?.address, name: fn?.name, currentAddress, onSelect: navigation.select,
    problem: code.graph.error ?? code.problem, loading: code.loading || code.graph.loading,
  };
  const help = activeInstance?.getCommandCatalog();
  const views = viewsOf(!!help && listingEngines(help).length > 0);
  const titleOf = (view: string) => views.find(({ id }) => id === view)?.title ?? 'Comparison';
  const renaming = {
    onRename: (at: Address) => void renameAt(at).catch(report),
    onRenameVariable: (start: Address, name: string) => void renameVariable(start, name).catch(report),
  };
  const decompiled = activeInstance && <DecompilerView key={activeTabId} rizin={activeInstance} revision={analysisRevision} address={currentAddress} jump={seeks}
    names={functionNames} menu={onRow.menu} onSelect={navigation.select} onFollow={navigation.openFunction} onSeek={navigation.openCode} onBeside={navigation.openBeside} {...renaming} />;

  const addressText = address64(here) ?? 'Invalid address';
  const mainFunction = (fn ?? findFunctionAt(currentAddress, functions)) as RzFunction | undefined;
  const inFunction = beside ? findFunctionAt(here, functions) as RzFunction | undefined : mainFunction;
  const markHere = marks.find(mark => address64(mark.address) === addressText);
  const recent = () => recentPlaces(trail ?? activeTab?.trail ?? noTrail, functionNames, views);
  const entries = infoPayload?.entries as { vaddr?: Address }[] | undefined;
  const entry = Array.isArray(entries) && entries[0]?.vaddr !== undefined ? address64(entries[0].vaddr) : null;
  const report = (error: unknown) => { if (activeInstance) reportFailure(activeInstance, error); };

  const removeBookmark = ({ name, address }: Bookmark) => setBookmark(address, null).then(() => toast('Bookmark removed', {
    description: name, action: { label: 'Undo', onClick: () => void setBookmark(address, name).catch(report) },
  }), report);
  const renameBookmark = ({ name, address }: Bookmark) =>
    askText('Bookmark name', { value: name, accept: 'Rename', take: text => setBookmark(address, namedText(text)) });
  const toggleBookmark = async (address: Address) => {
    const at = address64(address)!;
    const known = marks.find(mark => address64(mark.address) === at);
    if (known) return removeBookmark(known);
    await askText('Bookmark name', { value: at, take: text => setBookmark(address, namedText(text)) });
  };
  // the engine can be slow. a question belongs to the last key and to the file on screen.
  const lastAsked = useRef(0);
  const asksFor = (rizin: RizinInstance) => {
    const mine = ++lastAsked.current;
    return () => mine === lastAsked.current && shown.current.instance === rizin;
  };
  const renameAt = async (at: Address) => {
    if (!activeInstance) return;
    const rizin = activeInstance;
    const wanted = asksFor(rizin);
    const known = functionsByStart.get(at);
    if (known) {
      await askText('New function name', { accept: 'Rename', value: known.name, code: true, take: text => handleRenameFunction(at, namedText(text)) });
      return;
    }
    const address = address64(at)!;
    const { flag } = await rizin.describeAddress(at);
    if (!wanted()) return;
    const old = flag && addressValue(flag.address) === at ? flag.name : '';
    await askText('Name of ' + address, {
      accept: old ? 'Rename' : 'Save', value: old, code: true, hint: 'Letters, digits, dots, colons, dashes and underscores.',
      take: async text => {
        const name = namedText(text);
        if (name === old) return;
        await rizin.flags('*', old ? { kind: 'rename', name: old, next: name } : { kind: 'add', name, address, size: 1 });
        succeeded(rizin, old ? 'Renamed' : 'Named ' + address);
      },
    });
  };
  const renameVariable = async (start: Address, name: string) => {
    if (!activeInstance) return;
    const rizin = activeInstance;
    await askText('New name of ' + name, {
      accept: 'Rename', value: name, code: true,
      take: async text => {
        const next = namedText(text);
        if (next === name) return;
        await rizin.editFunction(start, { kind: 'rename-variable', name, next });
        succeeded(rizin, 'Variable renamed');
      },
    });
  };
  const commentAt = async (at: Address) => {
    if (!activeInstance) return;
    const address = address64(at)!;
    const wanted = asksFor(activeInstance);
    const stored = await activeInstance.readComment(at);
    if (!wanted() || !activeTab) return;
    const { comments } = activeTab;
    await askText('Comment at ' + address, {
      value: draftAt(comments.getState(), at)?.text ?? stored, lines: true, hint: 'An empty text removes the comment.',
      draft: { stored, keep: text => keepDraft(comments, at, text === null ? null : { text }) },
      take: text => text === stored ? undefined : handleSetComment(at, text),
    });
  };
  const inCode = currentView === 'disasm' || currentView === 'graph' || currentView === 'decompiler';
  // where the instruction on screen leads.
  const leads = useMemo(() => {
    const at = small ? code.lines.find(({ offset }) => addressValue(offset) === currentAddress) : undefined;
    return at && (leadsTo(at)[0] ?? null);
  }, [small, code.lines, currentAddress]);
  const openReferences = (address: Address = here) => navigation.seek(address, 'xrefs');
  // the same key goes back to the listing.
  const turnTo = (view: ActivePanel) => navigation.openView(currentView === view ? 'disasm' : view);
  const openNeighbour = (by: -1 | 1) => {
    const next = besideFunction(functions, mainFunction?.offset ?? currentAddress, by);
    if (next) handleFunctionSelect(next);
    else toast.info(by > 0 ? 'No function after this one' : 'No function before this one');
  };
  const goToByte = (offset: number) => {
    const [address] = links.addressesOf(offset);
    if (currentView === 'hex' || address === undefined) navigation.openFile(offset);
    else navigation.openCode(address);
  };
  const compare = () => {
    if (companion === 'comparison') setCompanion(activeTabId!, 'none');
    setComparison(true);
  };

  useEffect(() => { lastViews.current[placeOf(currentView).id] = currentView; }, [currentView]);
  const closeList = () => setOver(shown => shown === 'functions' ? null : shown);
  const view = (id: ActivePanel) => {
    closeList();
    navigation.openView(id);
  };
  const inspectorWanted = inspectorOpen ?? (companion === 'none' || stacked ? roomy : roomySplit);
  const listShown = functionsBeside ? sidebarOpen : over === 'functions';
  const inspectorShown = inspectorBeside ? inspectorWanted : over === 'inspector';
  const parts = useMemo(() => ({ functions: listShown, inspector: inspectorShown, drawer: showDrawer }), [listShown, inspectorShown, showDrawer]);
  const togglePart = (part: Part) => {
    if (part === 'functions') {
      if (functionsBeside) toggleSidebar();
      else setOver(over === 'functions' ? null : 'functions');
    } else if (part === 'inspector') {
      if (inspectorBeside) setInspectorOpen(!inspectorWanted);
      else setOver(over === 'inspector' ? null : 'inspector');
    } else if (small) navigation.openView('terminal');
    else if (!drawerOpen || showDrawer) {
      drawerAsked.current = !drawerOpen && !!activeInstance;
      setDrawerOpen(!drawerOpen);
    }
    // the only terminal is already on screen.
    else mainRef.current?.closest('[data-work]')?.querySelector<HTMLElement>('.xterm-helper-textarea')?.focus();
  };

  const openAssistant = (id: string) => {
    const tab = tabById(id);
    if (!tab) return;
    const place = tab.trail.places[tab.trail.index];
    if (!small) {
      if ((id === activeTabId ? currentView : place.view) !== 'assistant') setCompanion(id, 'assistant');
    } else if (id === activeTabId) navigation.openView('assistant');
    else updateTab(id, { trail: visit(tab.trail, { ...place, view: 'assistant', filter: '' }) });
    handleSwitchTab(id);
  };
  // the question waits in the field, the person sends it.
  const askAbout = (address: Address) => {
    if (!activeTabId) return;
    const at = address64(address)!, fn = findFunctionAt(address, functions) as RzFunction | undefined;
    updateTab(activeTabId, { question: !fn ? `What is at ${at}?` : address64(fn.offset) === at ? `What does ${fn.name} at ${at} do?` : `What happens at ${at} in ${fn.name}?` });
    closeList();
    openAssistant(activeTabId);
  };
  // a function has a prototype and variables, other bytes are marked as data.
  const typeAt = (address: Address) => setInspector({ address, part: findFunctionAt(address, functions) ? 'function' : 'overrides' });

  const act: Page['act'] = useSteady({
    open: handleAddBinary, openProject: projectFiles.choose, openAnotherWay: () => void openAnotherWay(),
    saveProject: format => void handleSaveProject(format), saveBinary: () => void handleExportBinary(), saveText: () => void handleExportBinary(true),
    snapshot: () => void handleSnapshot(), history: () => setHistoryOpen(true),
    closeTab: () => { if (activeTabId) void handleCloseTab(activeTabId); }, home: () => void handleGoHome(),
    replay: direction => void activeInstance?.replayEdit(direction).then(edit => {
      succeeded(activeInstance, direction === 'undo' ? 'Byte edit undone' : 'Byte edit restored');
      // an end that is gone again has no place, the last byte stands for it.
      if (edit && shown.current.instance === activeInstance) goToByte(Math.max(0, Math.min(edit.offset, activeInstance.imageSize - 1)));
    }).catch(report),
    lock: () => void handleToggleWriteMode(), rename: () => void renameAt(here).catch(report), comment: () => void commentAt(here).catch(report),
    type: () => typeAt(here), copyAddress: () => void copyText(addressText), references: () => openReferences(), bytes: () => navigation.openHex(here),
    copyBytes: () => void copyBytes().catch(report), ask: () => askAbout(here), find: () => find(), hideHits: () => activeInstance?.markHits([]),
    view, splitWith: pane => { if (activeTabId) setCompanion(activeTabId, pane); }, toggle: togglePart,
    appearance: change => { if (change.theme) setTheme(change.theme); if (change.density) setDensity(change.density); }, resetLayout,
    column: name => {
      const { showLineNumbers, showBytes, showSourceLines, setShowLineNumbers, setShowBytes, setShowSourceLines } = useSettingsStore.getState();
      if (name === 'bytes') setShowBytes(!showBytes);
      else if (name === 'source') setShowSourceLines(!showSourceLines);
      else setShowLineNumbers(!showLineNumbers);
    },
    step: navigation.step, search: openPalette, goTo: address => openPlace({ address: addressValue(address)! }), revisit: navigation.move,
    entry: () => { if (entry) navigation.openCode(entry); }, start: () => navigation.openFile(0), neighbour: openNeighbour,
    bookmark: () => void toggleBookmark(here), workspace: () => setSearchOpen(true),
    analyze: () => setAnalysisOpen(true), resume: handleStartAnalysis, cancel: handleCancelJob, restart: restartEngine, compare,
    inspect: () => setInspector({}), evaluate: () => setInspector({ part: 'evaluate' }), types: () => setDeclaring(true),
    strings: () => void activeInstance?.reloadReport('strings').then(() => succeeded(activeInstance, 'Strings read')).catch(report),
    debug: () => debugInput.current?.click(), findDebug: () => setFindingDebug(true), typeList: () => explore({ table: 'tj' }), readFormat: () => setReadingFormat(true), link: () => setLinkOpen(true), problem: () => setProblemOpen(true),
    analyzeOnline: () => setServerDialog('analysis'), send: () => setServerDialog('send'), share: () => setServerDialog('share'),
    log: () => setLogOpen(true), memory: () => setMappedAddress(addressText),
    settings: (section, row) => setSettingsDialogOpen(true, section, row), shortcuts: () => setShortcutsDialogOpen(true), formats: () => setFormatsOpen(true),
    licenses: () => openText('licenses.txt'),
  });
  const page: Page = {
    closed: activeInstance ? undefined : loadError ? 'This file is not open.' : 'The file is still opening.',
    failed: !!loadError && !activeInstance,
    temporary: !!currentFile?.temporary,
    small,
    tabs: { open: tabs.length, most: maxTabs },
    writable: writeMode,
    busy: { locking, saving: savingProject, exporting: exportingBinary, snapshot: snapshotting },
    placed,
    binary: activeInstance?.changes.download ? 'edited, not downloaded yet' : '', text: text?.form,
    // read when the menu opens.
    get hits() { return activeInstance?.hits.length ?? 0; },
    get finds() { return !!mainRef.current && !!finderOf(mainRef.current); },
    bare: currentFile?.target ? 'Only a file with its detected processor takes one.' : undefined,
    get edits() { return activeInstance?.edits ?? { undo: false, redo: false }; },
    views, view: currentView, pane: companion, shown: parts,
    steps: { back: !!trail && neighbour(trail, -1) !== null, forward: !!trail && neighbour(trail, 1) !== null },
    address: addressText, marked: !!markHere, marks, entry,
    get recent() { return recent(); },
    get analysis() {
      return {
        running: analyzing, cancelling: !!activeInstance?.cancelling,
        unfinished: !!activeInstance && !analyzing && noteOf(activeInstance, !!activeTab?.stopped) !== null,
        stuck: activeInstance?.busySince != null,
      };
    },
    appearance: { theme, density },
    get columns() {
      const { showLineNumbers, showBytes, showSourceLines } = useSettingsStore.getState();
      return { addresses: showLineNumbers, bytes: showBytes, source: showSourceLines };
    },
    act,
  };
  const latest = useRef(page);
  latest.current = page;
  const [menus] = useState(() => lastingMenus(() => latest.current));
  // what the parts around the views call.
  // a restart puts another engine in the place of the one that a link or a question began with.
  const engineOf = (id: string) => {
    const entry = instancesRef.current.get(id);
    if (!entry?.ready || entry.instance.failure) throw new Error('This file is not open at the moment. Its engine is starting, or it has to be opened again in the page.');
    return entry.instance;
  };
  // the name and the notes, the rest follows the revision of the engine.
  const showChanged = async (id: string) => {
    const project = await getContext(id);
    const { tabs, replaceProject } = useTabStore.getState();
    const tab = tabs.find(tab => tab.id === id);
    if (project && tab && project.name !== tab.file.name) replaceProject(id, { ...tab.file, name: project.name });
    await rereadNotes(id);
  };
  const programOf = (id: string) => ({
    listTools: async () => engineOf(id).listTools(),
    callTool: async (...call: Parameters<RizinInstance['callTool']>) => {
      const answer = await engineOf(id).callTool(...call);
      if (call[0] === 'context_update' && !answer.isError) await showChanged(id);
      return answer;
    },
    changeTool: async (...call: Parameters<RizinInstance['changeTool']>) => engineOf(id).changeTool(...call),
    undoScript: async () => engineOf(id).undoScript(),
  });

  const on = useSteady({
    copy: (text: string) => void copyText(text),
    openFunction: (chosen: RzFunction) => { closeList(); handleFunctionSelect(chosen); },
    openBytes: (address: Address) => { closeList(); navigation.openHex(address); },
    openReferences: (address: Address) => { closeList(); openReferences(address); },
    ask: askAbout,
    closeOver: () => setOver(null),
    closeInspector: () => { if (parts.inspector) togglePart('inspector'); },
    moveByte: (offset: number, byKey: boolean) => { navigation.moveCursor(offset, byKey); renew(); },
    closeTab: (id: string) => void handleCloseTab(id),
    bookmark: () => void toggleBookmark(currentAddress),
    openMark: (address: Address) => { closeList(); openPlace({ address }); },
    renameMark: (mark: Bookmark) => void renameBookmark(mark),
    removeMark: (mark: Bookmark) => void removeBookmark(mark),
    openString: (address: Address) => { if (links.offsetOf(address) != null) navigation.openHex(address); else setMappedAddress(address64(address)); },
    searchStrings: (query: string) => setSearchOpen({ mode: 'records', search: { domain: 'strings', query } }),
    openScript, goToByte, typeCommand,
    // a terminal that comes with a file or a view leaves the keyboard where it is.
    drawerReady: () => {
      if (drawerAsked.current || document.activeElement === document.body) drawerRef.current?.focus();
      drawerAsked.current = false;
    },
    commands: () => [...commandsOf(menus), ...settingCommands(act.settings)],
    recent, panes: () => paneEntries(page),
    // where the keyboard goes when nothing had it before.
    main: () => { if (mainRef.current) enter(mainRef.current); },
  });
  // the menu of a row is about the address of the row.
  const actionsAt = (address: Address): AddressActions => {
    const at = address64(address)!;
    return {
      address: at, marked: marks.some(mark => address64(mark.address) === at), shown: parts,
      act: {
        ...act, rename: () => void renameAt(address).catch(report), comment: () => void commentAt(address).catch(report),
        type: () => typeAt(address), decode: () => setInspector({ address, part: 'overrides' }), evaluate: () => setInspector({ address, part: 'evaluate' }), copyAddress: () => void copyText(at),
        references: () => openReferences(address), bytes: () => navigation.openHex(address), bookmark: () => void toggleBookmark(address), ask: () => askAbout(address),
      },
    };
  };

  const codeKeys: Record<CodeCommand, () => void> = {
    goTo: () => openPalette(), references: () => openReferences(), rename: act.rename, comment: act.comment, type: act.type,
    graph: () => turnTo('graph'), hex: act.bytes, decompiler: () => turnTo('decompiler'), ask: act.ask, back: () => navigation.step(-1),
  };
  // the same in the second pane, which turns itself. a graph can not stay at an address of its own.
  const turnPane = (view: Companion) => { if (activeTabId) setCompanion(activeTabId, companion === view ? 'disasm' : view); };
  const paneKeys: typeof codeKeys = {
    ...codeKeys, graph: () => pinned ? navigation.seek(here, 'graph') : turnPane('graph'),
    decompiler: () => turnPane('decompiler'), back: () => pane ? navigation.stepBeside(-1) : navigation.step(-1),
  };
  // the part with the focus searches, and where the frame around the views has it, the main view. the browser itself would only find what is drawn.
  const find = (part?: HTMLElement | null) => {
    if (!activeInstance) return false;
    const places = part === secondRef.current ? [part] : [part?.matches('header') ? null : part, mainRef.current];
    if (!places.some(place => place && findIn(place))) toast.info(`Nothing to search in this view. ${keyText(KEYS.workspace)} searches the whole program.`);
    return true;
  };
  // the browser's own answer to these keys is held back, so they never do nothing.
  const sayOr = (why: string | undefined, run: () => void) => { if (why) toast.info(why); else run(); };
  useKeyboardShortcuts({
    page: {
      search: () => { if (useUIStore.getState().commandPaletteOpen) closePalette(); else openPalette(); },
      open: act.open, save: () => sayOr(page.closed ?? (savingProject ? 'The project is being saved.' : undefined), act.saveProject), workspace: () => sayOr(page.closed, act.workspace),
      functions: () => togglePart('functions'), inspector: () => togglePart('inspector'), drawer: () => togglePart('drawer'),
      settings: () => act.settings(), shortcuts: act.shortcuts,
    },
    // the keyboard goes along, on the tabs from one to the other.
    view: id => {
      if (id === currentView) on.main(); else if (!document.activeElement?.closest('[aria-label=Views]') && mainRef.current) waiting(mainRef.current).focus({ preventScroll: true });
      view(id);
    },
    undo: () => toast.info(currentView === 'hex' && !writeMode ? 'Unlock editing first.' : 'Only byte edits can be undone, in the Hex view or the Edit menu.'),
    step: navigation.step, find, code: (command, inPane) => { if (activeInstance) (inPane ? paneKeys : codeKeys)[command](); },
  });

  const fileName = currentFile?.name;
  const project = useMemo(() => activeInstance && fileName !== undefined ? { rizin: activeInstance, name: fileName } : null, [activeInstance, fileName]);
  const markOffsets = useMemo(() => marks.flatMap(({ address, name }) => { const offset = links.offsetOf(address); return offset === null ? [] : { offset, name }; }), [marks, links]);
  const edited = useEngineData(activeInstance, 'edited', analysisRevision,
    async rz => (await rz.compareRevision()).ranges.map(({ offset }) => offset), !!activeInstance?.changes.bytes).value;
  const editedOffsets = activeInstance?.changes.bytes && edited ? edited : NOWHERE;
  const cursorOffset = bytePane ? byteCursor() : links.offsetOf(here);
  const addressOf = useCallback((offset: number) => links.addressesOf(offset)[0] ?? null, [links]);
  const online = useOnline();
  const read = activeInstance && readNotes.get(activeInstance);
  const notes = warnings.filter(({ id }) => !read?.has(id));
  const setReadNotes = (ids: ReadonlySet<string>) => {
    if (activeInstance) readNotes.set(activeInstance, ids);
    renew();
  };
  const savedAt = activeTabId ? instancesRef.current.get(activeTabId)?.savedAt : undefined;
  const located = activeInstance && activeTabId && activeInstance.currentFile === currentFile;

  const first = launchedFile ?? currentFile;
  if (!sessionReady && first && (isLoading || !loadError)) return (
    <FirstLoad name={first.name} size={first.size} phase={loadPhase} loaded={loaded}
      cancel={() => { if (activeTabId) void handleCloseTab(activeTabId); }} />
  );

  const functionList = <div className="flex h-full min-h-0 flex-col">
    <FunctionsView className="min-h-0 flex-1" key={activeTabId} functions={functions} analyzing={analyzing} opened={analysisReady} tab={currentFile?.tab} selected={fn ? target?.address : null}
      onSelect={on.openFunction} onRename={handleRenameFunction} onShowInHex={on.openBytes} onReferences={on.openReferences} onAsk={on.ask} />
    {activeTabId && activeInstance && <Marks id={activeTabId} marks={marks} current={markHere} temporary={activeInstance.temporary} open={marksOpen} onToggle={toggleMarks}
      onOpen={on.openMark} onShowInHex={on.openBytes} onRename={on.renameMark} onRemove={on.removeMark} copy={on.copy} />}
  </div>;
  const inspection = activeInstance && analysisReady && (bytePane ? (
    <ByteInspector key={activeTabId + bytePane} pane={bytePane} instance={activeInstance} revision={analysisRevision} close={small ? on.closeOver : undefined} />
  ) : (
    <Inspector key={activeTabId} instance={activeInstance} address={here} revision={analysisRevision} fn={inFunction?.offset ?? null} sections={sections}
      bits={Number((infoPayload?.binaryInfo as { bits?: number } | undefined)?.bits) || 64} mark={markHere?.name}
      open={navigation.openCode} copy={on.copy} edit={act.inspect} onComment={act.comment} onReferences={act.references} close={small ? on.closeOver : undefined} />
  ));

  const assistant = activeInstance && activeTabId && (
    <Suspense fallback={<Opening>Loading the assistant…</Opening>}>
      <AssistantView key={activeTabId} project={activeTabId} temporary={activeInstance.temporary} program={programOf(activeTabId)} undoQuestion={activeInstance.undoQuestion} functions={functions} sections={sections} offsetOf={links.offsetOf}
        open={navigation.openCode} settings={openAssistantSettings} question={activeTab?.question} onQuestionTaken={clearQuestion} />
    </Suspense>
  );

  const mainView = (
    <main ref={mainRef} aria-label={titleOf(currentView)} data-pane="" tabIndex={-1} onFocus={() => setFront(false)} className="relative h-full bg-sheet outline-none">
      <span data-wait="" tabIndex={-1} className="sr-only" />
      {loadError && !activeInstance && !isLoading ? (
        <OpenFailed name={currentFile?.name} problem={loadError} phase={loadPhase} temporary={!!currentFile?.temporary} retry={() => setLoadAttempt(attempt => attempt + 1)}
          openAnotherWay={() => void openAnotherWay()} history={() => setHistoryOpen(true)} startAgain={() => void startAgain()} close={act.closeTab} />
      ) : (!analysisReady || isLoading) && sessionReady && <OpeningNext size={currentFile?.size} phase={loadPhase} loaded={loaded} />}
      {currentView === 'terminal' && terminalStays && (
        <RizinTerminal rizin={activeInstance} className="h-full w-full" pendingCommand={activeTab?.command} onPendingCommandConsumed={clearPendingCommand} starting={activeTab?.starting} onStarted={clearStarting}
          draft={activeTab?.draft} onDraftConsumed={clearDraft} onRestart={restartEngine} onOpenScript={on.openScript} onClose={act.closeTab} />
      )}
      {currentView === 'disasm' && disassembly}
      {currentView === 'decompiler' && decompiled}
      {currentView === 'hex' && activeInstance && <HexView key={activeTabId} rizin={activeInstance} size={imageSize} writeMode={writeMode} discard={discardChanges}
        named={named} bigEndian={bigEndian} addressesOf={links.addressesOf} onCursor={on.moveByte} onCode={navigation.openCode} valuesBeside={parts.inspector ? on.closeInspector : undefined} />}
      {currentView === 'strings' && <StringsView key={activeTabId} strings={strings} {...tableControls}
        state={reports?.strings} onReload={async scan => activeInstance?.reloadReport('strings', scan)} progress={activeInstance && <Reading instance={activeInstance} />} onReferences={openReferences} onAsk={on.ask} />}
      {currentView === 'graph' && flowGraph && <Suspense fallback={<Opening>Loading the graph…</Opening>}><GraphView key={activeTabId} {...flowGraph} onSeek={address => navigation.seek(address, 'graph')} /></Suspense>}
      {currentView === 'xrefs' && activeInstance && <XrefsView rizin={activeInstance} revision={analysisRevision} address={currentAddress} onSeek={navigation.openCode} onBeside={navigation.openBeside} />}
      {currentView === 'explorer' && activeInstance && <Suspense fallback={<Opening>Loading Explorer…</Opening>}>
        <ExplorerView projectId={activeTabId!} currentAddress={currentAddress} inspect={setMappedAddress} key={activeTabId} rizin={activeInstance} revision={analysisRevision}
          wanted={activeTab?.explore} onWantedTaken={exploreTaken} onPhysical={navigation.openFile} onSeek={navigation.openCode} onBeside={navigation.openBeside} onHex={navigation.openHex}
          onDebug={act.debug} onFindDebug={act.findDebug} onOpen={file => setOpening({ file })} onLibrary={file => void openLibrary(file)} onAnalyzeAgain={() => void analyzeAgain()} {...headers} />
      </Suspense>}
      {currentView === 'flags' && activeInstance && <FlagsView key={activeTabId + viewFilter} rizin={activeInstance} revision={analysisRevision} filter={viewFilter} onSeek={navigation.openCode} onBeside={navigation.openBeside} />}
      {currentView === 'callgraph' && activeInstance && <Suspense fallback={<Opening>Loading the graph…</Opening>}><CallGraphView key={activeTabId} {...graphs} rizin={activeInstance} revision={analysisRevision} address={currentAddress}
        onSelect={(address, byKey) => navigation.seek(address, undefined, '', byKey)} onSeek={navigation.openCode} /></Suspense>}
      {currentView === 'scripts' && activeInstance && <Suspense fallback={<Opening>Loading the editor…</Opening>}>
        <ScriptsView key={activeTabId} rizin={activeInstance} sent={activeTab?.script} onSentConsumed={clearSentScript} onRestart={restartEngine} controls={tableControls} />
      </Suspense>}
      {currentView === 'assistant' && assistant}
      {currentView === 'imports' && activeInstance && <ImportsView key={activeTabId} imports={imports} relocations={infoPayload?.relocations} rizin={activeInstance} revision={analysisRevision}
        onLibrary={({ file, address }) => void openLibrary(file, address)} source={tableControls.source} state={reports?.imports} onReload={async () => activeInstance?.reloadReport('imports')} onNavigate={navigation.openCode} onBeside={navigation.openBeside} />}
      {currentView === 'exports' && <ExportsView key={activeTabId} exports={exports} state={reports?.exports} onReload={async () => activeInstance?.reloadReport('exports')} {...tableControls} />}
      {currentView === 'sections' && <SectionsView key={activeTabId} sections={sections} {...tableControls} {...headers} />}
      {currentView === 'info' && <HeaderInfoPanel key={activeTabId} rizin={activeInstance} revision={analysisRevision} info={infoPayload} fileSize={imageSize} sections={sections} {...headers} onNavigate={navigation.openCode} onBeside={navigation.openBeside} onFile={navigation.openFile} onView={navigation.openView} />}
    </main>
  );

  const readsCode = companion === 'disasm' || companion === 'decompiler';
  const paneLink = readsCode ? { label: pinned ? 'Follow address' : 'Pin address', change: () => pinned ? navigation.followMain() : navigation.openBeside(currentAddress) }
    : companion === 'hex' ? {
      label: activeTab?.pinnedOffset == null ? 'Pin cursor' : 'Follow address',
      change: () => setCompanion(activeTabId!, 'hex', activeTab?.pinnedOffset == null ? activeInstance?.paneCursor : undefined),
    } : undefined;
  const secondPane = showCompanion && activeTabId && (
    <section ref={secondRef} aria-label="Second pane" data-pane="" data-beside={companion} tabIndex={-1} className="flex h-full flex-col bg-sheet outline-none" onFocus={() => setFront(true)} onKeyDown={event => {
      if (!pane || !event.altKey || !/^Arrow(Left|Right)$/.test(event.key) || historyKey(event.nativeEvent) !== 'go') return;
      event.preventDefault();
      event.stopPropagation();
      navigation.stepBeside(event.key === 'ArrowLeft' ? -1 : 1);
    }}>
      {companion !== 'terminal' && <PaneHead title={titleOf(companion)} close={() => setCompanion(activeTabId, 'none')} closeLabel="Close pane" link={paneLink}
        steps={readsCode && pane ? { back: neighbour(pane, -1) !== null, forward: neighbour(pane, 1) !== null, go: navigation.stepBeside } : undefined}
        place={companion === 'hex' ? <ByteStatus pane="second" /> : readsCode && pinned ? formatAddress(pinned.address, 0) : undefined} />}
      <div className="min-h-0 flex-1">
        {companion === 'terminal' && <RizinTerminal rizin={activeInstance} className="h-full w-full" onRestart={restartEngine} onOpenScript={on.openScript} onClose={act.closeTab}
          head={tools => <PaneHead title={titleOf(companion)} close={() => setCompanion(activeTabId, 'none')} closeLabel="Close pane">{tools}</PaneHead>} />}
        {companion === 'graph' && flowGraph && <Suspense fallback={<Opening>Loading the graph…</Opening>}><GraphView key={activeTabId} {...flowGraph} onSeek={navigation.openCode} onBeside={navigation.openCode} besideTitle="Open in main view" /></Suspense>}
        {companion === 'disasm' && (pinned
          ? <PinnedCode key={activeTabId} source={source} place={pinned} go={navigation.moveBeside} {...rowActions} {...written} onBeside={navigation.openCode} besideTitle="Open in main view" />
          : disassembly)}
        {companion === 'decompiler' && activeInstance && (pinned
          ? <DecompilerView key={activeTabId} rizin={activeInstance} revision={analysisRevision} address={pinned.address} jump={pinned} pinned
            names={functionNames} menu={onRow.menu} onSelect={(address, byKey) => navigation.moveBeside({ ...pinned, address }, byKey)}
            onFollow={address => navigation.moveBeside({ ...pinned, address, listing: { address } })}
            onSeek={navigation.openCode} onBeside={navigation.openCode} besideTitle="Open in main view" {...renaming} />
          : decompiled)}
        {companion === 'assistant' && assistant}
        {companion === 'comparison' && activeInstance && <Suspense fallback={null}>
          <div className="relative flex h-full flex-col gap-3 overflow-auto p-3 text-sm"><ProjectComparison key={activeTabId} id={activeTabId} rizin={activeInstance} seek={navigation.openCode} /></div>
        </Suspense>}
        {companion === 'hex' && activeInstance && (linkedOffset == null
          ? <p className="p-3 text-ink-2">The file does not hold this address. Inspect mapped bytes to read the memory there.</p>
          : <HexView key={activeTabId} rizin={activeInstance} size={imageSize} writeMode={writeMode} discard={discardChanges} linkedOffset={linkedOffset}
            named={named} bigEndian={bigEndian} addressesOf={links.addressesOf} onCursor={offset => setBesideByte({ by: besideBy, offset })} onCode={navigation.openCode} />)}
      </div>
    </section>
  );

  const closedNotes = warnings.length > notes.length && (warnings.length === 1 ? '1 note' : warnings.length + ' notes');
  const closeStatus = () => setStatusOpen(false);
  const analysisState = <AnalysisState instance={activeInstance} stopped={!!activeTab?.stopped} strip={small} onStart={handleStartAnalysis} onCancel={handleCancelJob} onRestart={restartEngine} />;
  // on a small screen they are lists, which an action closes.
  const saveState = (leaveList?: () => void) => <SaveState changes={changes} pending={pendingSave && !currentFile?.temporary} history={currentFile?.temporary ? undefined : act.history}
    text={currentFile?.temporary ? currentFile.data instanceof Blob ? 'private, read from disk' : 'private, in memory only' : savedAt ? 'saved ' + new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
    steps={{
      Bytes: { label: 'Save binary', run: act.saveBinary, blocked: exportingBinary ? 'The binary is being saved.' : undefined },
      ...currentFile?.temporary ? {} : { 'Analysis and notes': { label: 'Snapshot', run: act.snapshot, blocked: snapshotting ? 'The snapshot is being saved.' : undefined } },
      Project: { label: 'Save project', run: () => act.saveProject(), blocked: savingProject ? 'The project is being saved.' : undefined },
    }} leaveList={leaveList} />;
  const engineState = (leaveList?: () => void) => <EngineState engines={instancesRef} missing={activeInstance ? undefined : loadError ? 'Not open' : 'Loading'} show={handleSwitchTab} report={reportFailure} leaveList={leaveList} />;
  const rowEntries = activeInstance && inCode && addressEntries(page, leads);
  const row = small && !parts.functions ? shownRow ?? (rowEntries ? { label: addressText, entries: () => rowEntries } : null) : null;

  const search = (
    <Omnibar tab={activeTabId} rizin={activeInstance} closed={page.closed} failed={page.failed} revision={analysisRevision} address={currentAddress} views={views}
      here={fn && target ? (functionNames.get(target.address) ?? '') + distance(target.address, currentAddress) : undefined}
      functions={functions} strings={ranked} imports={imports} exports={exports} sections={sections} marks={marks} recent={on.recent}
      commands={on.commands} help={help} locate={locateText} open={openPlace} revisit={navigation.move}
      inspect={setMappedAddress} bookmark={on.bookmark} marked={marks.some(({ address }) => address64(address) === address64(currentAddress))} onString={on.openString}
      onSelectFunction={handleFunctionSelect} onSelectView={act.view} onRunCommand={handleRunCommand} onTypeCommand={on.typeCommand}
      onSearch={on.searchStrings} main={on.main} />
  );

  return (
    <div className="app-height flex flex-col overflow-hidden bg-chrome text-ink">
      <h1 translate="no" className="sr-only">{currentFile?.name}</h1>
      <input aria-label="Debug file" ref={debugInput} type="file" className="hidden" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) explore({ debug: file });
      }} />
      <input aria-label="Add binary" ref={addInputRef} type="file" className="hidden" onChange={handleAddFileSelected} />
      {small ? (
        <SmallBar menus={menus} tabs={tabs} active={activeTabId} onSelect={handleSwitchTab} onClose={on.closeTab} onAdd={handleAddBinary}
          full={atTabLimit ? `Up to ${maxTabs} binaries can be open at once.` : undefined} back={page.steps.back ? () => navigation.step(-1) : undefined}
          find={() => openPalette()} showStatus={() => setStatusOpen(true)} changed={!!activeInstance?.changes.download}>{search}</SmallBar>
      ) : (
        <Bar menus={menus} narrow={!functionsBeside} home={act.home} steps={page.steps} step={navigation.step} search={search}
          tabs={<FileTabs row={fileTabs} tabs={tabs} active={activeTabId} most={maxTabs} onSelect={handleSwitchTab} onClose={on.closeTab} onAdd={handleAddBinary} />} />
      )}
      <Band tab={currentFile?.tab ?? null} instance={activeInstance} address={here} revision={analysisRevision} bytes={activeInstance ? fileBytes : null} size={activeInstance ? imageSize : 0} sections={sections} functions={functions} strings={texts} offsetOf={links.offsetOf} addressOf={addressOf}
        offset={activeInstance ? cursorOffset : null} marks={markOffsets} edited={editedOffsets} running={analyzing} theme={resolvedThemeId} onGo={on.goToByte} />

      {activeInstance && currentFile && !currentFile.temporary && activeInstance.currentFile === currentFile && (
        <SaveRecovery key={currentFile.id} id={currentFile.id} name={currentFile.name} instance={activeInstance}
          exportProject={() => handleSaveProject()} fork={recoverFork} reload={reloadSaved} />
      )}
      <EngineNotes notes={notes} close={id => setReadNotes(new Set(read).add(id))} />

      <div className="relative flex min-h-0 flex-1">
        {parts.functions && !small && (
          <Dock id="functions" side="left" label="Resize function list" width={docks.functions} min={200} max={480} onWidth={width => setDock('functions', width)}
            over={!functionsBeside} close={on.closeOver}>{functionList}</Dock>
        )}
        <div data-work="" className="flex min-w-0 flex-1 flex-col md:min-w-[360px]">
          {small ? (short || !parts.functions) && (
            <PlaceTabs views={views} current={currentView} onView={act.view} all={short} row={short ? row : null} shown={parts} toggle={act.toggle} />
          ) : (
            <ViewTabs views={views} current={currentView} onView={navigation.openView} panes={on.panes} split={companion !== 'none'} disabled={!activeInstance}
              shown={parts} toggle={act.toggle} />
          )}
          <div className="relative flex min-h-0 flex-1 flex-col">
            {parts.functions && small && (
              <Dock id="functions" side="left" label="Resize function list" width={docks.functions} min={200} max={480} onWidth={width => setDock('functions', width)}
                over full close={on.closeOver}>{functionList}</Dock>
            )}
            <ViewMemory value={activeInstance && keptViews(activeInstance)}>
              <Split stacked={stacked} size={activeTab?.paneWidth ?? 42} onSize={size => { if (activeTabId) sizeCompanion(activeTabId, size); }} main={mainView} second={secondPane || null} />
            </ViewMemory>
          </div>
          {showDrawer && (
            <Drawer label="Terminal drawer" resize="Resize terminal drawer" height={docks.drawer} onHeight={height => setDock('drawer', height)}>
              <RizinTerminal ref={drawerRef} rizin={activeInstance} className="min-h-0 w-full flex-1" pendingCommand={activeTab?.command} onPendingCommandConsumed={clearPendingCommand} starting={activeTab?.starting} onStarted={clearStarting}
                draft={activeTab?.draft} onDraftConsumed={clearDraft} onReady={on.drawerReady} onRestart={restartEngine} onOpenScript={on.openScript} onClose={act.closeTab}
                head={tools => <PaneHead title="Terminal" close={() => setDrawerOpen(false)} closeLabel="Close terminal drawer">{tools}</PaneHead>} />
            </Drawer>
          )}
          {parts.inspector && small && (
            <Drawer label="Inspector" resize="Resize inspector" height={docks.sheet} onHeight={height => setDock('sheet', height)}>{inspection}</Drawer>
          )}
        </div>
        {parts.inspector && !small && (
          <Dock id="inspector" side="right" label="Resize inspector" width={docks.inspector} min={240} max={560} onWidth={width => setDock('inspector', width)}
            over={!inspectorBeside} close={on.closeOver}>{inspection}</Dock>
        )}
      </div>

      <NoticePlace />
      <AssistantAsks current={activeTabId} onScreen={currentView === 'assistant' || (showCompanion && companion === 'assistant') ? activeTabId : null} nameOf={nameOf} open={openAssistant} />
      <LinkQuestions current={activeTabId} nameOf={nameOf} />
      {small ? <>
        {row && !short && <ActionBar row={row} />}
        {analysisState}
        {!short && <Places current={parts.functions ? 'functions' : placeOf(currentView).id}
          onPlace={place => place === 'functions' ? setOver('functions') : view(viewIn(place, lastViews.current))} />}
        <Sheet title="Status" open={statusOpen} close={closeStatus}>
          {located && analysisReady && <StatusRow name="Address">
            <Location key={'path:' + activeTabId} instance={activeInstance} address={here} revision={analysisRevision} links={links} sections={sections}
              copy={on.copy} open={address => { closeStatus(); navigation.openCode(address); }} className="h-auto min-h-11 flex-wrap border-0 px-0 font-mono" />
          </StatusRow>}
          {located && analysisReady && activeInstance.hasApplyProject && <RangeChoice rizin={activeInstance} revision={analysisRevision} address={here} row />}
          {activeInstance && <Selected instance={activeInstance} row />}
          {activeInstance && <StatusRow name="Command">
            <CommandChip instance={activeInstance} view={currentView} copy={on.copy} run={command => { closeStatus(); handleRunCommand(command); }}
              showLog={() => { closeStatus(); act.log(); }} className="h-11 w-full border-0 px-0 font-mono" />
          </StatusRow>}
          <StatusRow name="Access">
            <p className="flex-1">{writeMode ? 'editing' : 'read only'}</p>
            <Button variant="outline" size="sm" disabled={!activeInstance || locking} onClick={act.lock}>{writeMode ? 'Lock editing' : 'Unlock editing'}</Button>
          </StatusRow>
          {activeTabId && <LinkState row tab={activeTabId} open={() => { closeStatus(); act.link(); }} />}
          {saveState(closeStatus)}
          <StatusRow name="Engine">{engineState(closeStatus)}</StatusRow>
          {closedNotes && <StatusRow name="Notes"><Button variant="outline" size="sm" onClick={() => { closeStatus(); setReadNotes(new Set()); }}>Show {closedNotes}</Button></StatusRow>}
          {!online && <StatusRow name="Network">Offline. The page keeps working.</StatusRow>}
        </Sheet>
      </> : (
        <StatusLine>
          {located && analysisReady && <Location key={'path:' + activeTabId} instance={activeInstance} address={here} revision={analysisRevision} links={links} sections={sections} copy={on.copy} open={navigation.openCode} className={noted ? 'max-lg:hidden' : undefined} />}
          {located && analysisReady && activeInstance.hasApplyProject && <RangeChoice rizin={activeInstance} revision={analysisRevision} address={here} />}
          {bytePane ? <ByteStatus pane={bytePane} className="border-r border-rule px-3" /> : activeInstance && <Selected instance={activeInstance} />}
          {activeInstance && <CommandChip instance={activeInstance} view={currentView} copy={on.copy} run={handleRunCommand} showLog={act.log} className={noted ? '[@media(max-width:1439.98px)]:hidden' : 'max-md:hidden'} />}
          {analysisState}
          {activeTabId && <LinkState tab={activeTabId} open={act.link} />}
          {closedNotes && <StatusButton title="Show the closed notes" onClick={() => setReadNotes(new Set())}>{closedNotes}</StatusButton>}
          {!online && <StatusPart title="The page keeps working without a connection.">offline</StatusPart>}
          {activeInstance?.changes.bytes && <StatusButton title={'Save binary\n' + changes} disabled={exportingBinary} onClick={act.saveBinary}>
            <span className="text-danger">{activeInstance.changes.download ? 'bytes changed' : 'bytes downloaded'}</span>
          </StatusButton>}
          <StatusButton title={writeMode ? 'Lock editing' : 'Unlock editing'} disabled={!activeInstance} aria-disabled={locking} onClick={() => { if (!locking) act.lock(); }}
            className={cn('w-[11ch] justify-center', writeMode && 'font-semibold text-ink')}>{writeMode ? 'editing' : 'read only'}</StatusButton>
          {saveState()}
          {engineState()}
        </StatusLine>
      )}

      {mappedAddress && located && <MappedView key={mappedAddress} instance={activeInstance} start={mappedAddress} close={() => setMappedAddress(null)}
        showFile={offset => { setMappedAddress(null); navigation.openFile(offset); }}
        bookmark={exact => {
          const known = marks.some(mark => address64(mark.address) === address64(exact));
          return <Button type="button" variant="outline" size="sm" onClick={() => void toggleBookmark(addressValue(exact)!)}>{known ? 'Remove bookmark' : 'Bookmark mapped address'}</Button>;
        }} />}

      {searchOpen && activeInstance && activeTabId && <Suspense fallback={null}>
        <WorkspaceSearch key={activeTabId} id={activeTabId} instance={activeInstance}
          address={here} functionAddress={inFunction?.offset}
          initial={searchOpen === true ? undefined : searchOpen}
          close={() => setSearchOpen(false)} addressesOf={links.addressesOf} offsetOf={links.offsetOf} seek={navigation.openCode} showBytes={navigation.openFile} />
      </Suspense>}

      {comparison && activeInstance && activeTabId && <Suspense fallback={null}>
        <ViewMemory value={keptViews(activeInstance)}>
          <ComparisonDialog key={activeTabId} id={activeTabId} rizin={activeInstance} close={() => setComparison(false)}
            seek={navigation.openCode} openBeside={small ? undefined : () => { setComparison(false); setCompanion(activeTabId, 'comparison'); }} />
        </ViewMemory>
      </Suspense>}

      {analysisOpen && activeInstance && activeTabId && <Suspense fallback={null}>
        <AnalysisDialog key={activeTabId} instance={activeInstance} start={handleRunPlan(activeInstance, activeTabId)}
          report={error => reportFailure(activeInstance, error)} close={() => setAnalysisOpen(false)} />
      </Suspense>}

      {serverDialog && activeInstance && activeTabId && currentFile && <Suspense fallback={null}>
        {serverDialog === 'analysis' && <OnlineAnalysis key={activeTabId} instance={activeInstance} onTaken={takenOnline(activeInstance)} close={() => setServerDialog(null)} />}
        {serverDialog === 'send' && <SendDialog key={activeTabId} instance={activeInstance} name={currentFile.name} close={() => setServerDialog(null)} />}
        {serverDialog === 'share' && <ShareDialog key={activeTabId} instance={activeInstance} name={currentFile.name} close={() => setServerDialog(null)} />}
      </Suspense>}

      {(linkOpen || invited) && activeInstance && activeTabId && currentFile && <Suspense fallback={null}>
        <LinkDialog key={activeTabId} tab={activeTabId} name={currentFile.name} program={programOf(activeTabId)} close={() => setLinkOpen(false)} />
      </Suspense>}

      {inspector && activeInstance && <Suspense fallback={null}>
        <ViewMemory value={keptViews(activeInstance)}>
          <AnalysisInspector key={activeTabId} instance={activeInstance} revision={analysisRevision}
            address={inspector.address ?? here} part={inspector.part} close={() => setInspector(null)} />
        </ViewMemory>
      </Suspense>}

      {declaring && activeInstance && <Suspense fallback={null}>
        <TypeWorkspace key={activeTabId} rizin={activeInstance} selection="import" address={here} close={() => setDeclaring(false)}
          onEdit={next => { if (!next) setDeclaring(false); }} />
      </Suspense>}

      {readingFormat && activeInstance && <Suspense fallback={null}>
        <FormatReader key={activeTabId} rizin={activeInstance} address={here} close={() => setReadingFormat(false)} />
      </Suspense>}

      {findingDebug && activeInstance && <Suspense fallback={null}>
        <FindDebugFile key={activeTabId} rizin={activeInstance} close={() => setFindingDebug(false)}
          onFound={debug => { setFindingDebug(false); explore({ debug }); }} />
      </Suspense>}

      {logOpen && activeInstance && <Suspense fallback={null}>
        <EngineLogDialog key={activeTabId} instance={activeInstance} close={() => setLogOpen(false)} copy={on.copy}
          run={command => { setLogOpen(false); handleRunCommand(command); }} />
      </Suspense>}

      <Settings project={project} />
      <Shortcuts />
      {problemOpen && <ProblemDialog close={() => setProblemOpen(false)} />}
      {formatsOpen && <Suspense fallback={null}><FormatsDialog close={() => setFormatsOpen(false)} /></Suspense>}
      <Dialog open={historyOpen} onOpenChange={open => { setHistoryOpen(open); if (!open) setExporting(false); }}>
        <DialogPanel title={exporting ? 'Export project' : 'Project history'} width="lg" focusFirst="dialog" className="grid content-start gap-4"
          text={exporting ? undefined : activeInstance ? 'Restore brings back names, analysis and bytes as they were then. Newer versions stay in the history.' : 'This project is not open. Fork a snapshot to continue from it in a separate project.'}
          actions={<>
            {!exporting && <Button variant="outline" title="Another processor, base or depth for the original file, as a new project"
              onClick={() => void openAnotherWay()}>Open in another way</Button>}
            <Button variant="outline" onClick={() => setExporting(!exporting)}>{exporting ? 'Back to the history' : 'Export'}</Button>
          </>}>
          {exporting && activeTabId ? <ProjectExports contextId={activeTabId} open={!!activeInstance} disabled={savingProject} placed={placed} attached={listedFiles.length > 0} onExport={(kind, withFiles) => void handleSaveProject(kind, withFiles)} /> : <>
          {activeTabId && <RevisionHistory key={activeTabId} contextId={activeTabId}
            disabled={analyzing || savingProject}
            restore={activeInstance ? handleRestoreRevision : undefined} openFork={activeInstance ? undefined : openCopy} />}
          {activeTabId && <ProjectNotes key={'notes:' + activeTabId} contextId={activeTabId} temporary={currentFile?.temporary} />}
          </>}
        </DialogPanel>
      </Dialog>
      {sourceAt && activeInstance && activeTabId && <SourceDialog rizin={activeInstance} projectId={activeTabId} revision={analysisRevision}
        at={sourceAt} close={() => setSourceAt(null)} />}
      {opening && <OpenDialog {...opening} privately={currentFile?.temporary} close={() => setOpening(null)} onOpen={file => {
        openFile(file);
        if (opening.address !== undefined && tabById(file.id)) setArrival({ id: file.id, address: opening.address });
      }} />}
      {projectFiles.view}
      {reading}
      {questions[0] && <LeaveDialog key={questions[0].id} {...questions[0]} />}
    </div>
  );
}

const openAssistantSettings = () => useUIStore.getState().setSettingsDialogOpen(true, 'assistant');
const Opening = ({ children }: { children: string }) => <p className="p-3 text-ink-2">{children}</p>;

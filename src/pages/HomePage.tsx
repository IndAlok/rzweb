import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PrivateChoice } from '@/components/file/PrivateChoice';
import { holdsProjects, useProjectFiles } from '@/components/file/ProjectFiles';
import { useWork } from '@/components/file/Work';
import { DropField } from '@/components/home/DropField';
import { HomeBar } from '@/components/home/HomeBar';
import { HomeFoot } from '@/components/home/HomeFoot';
import { homeMenus, type Home } from '@/components/home/homeMenus';
import { HomeSearch } from '@/components/home/HomeSearch';
import { Library } from '@/components/home/Library';
import { Reads } from '@/components/home/Reads';
import { useHomeKeys } from '@/components/home/useHomeKeys';
import { useLibrary } from '@/components/home/useLibrary';
import { FirstLoad } from '@/components/shell/Opening';
import { Button } from '@/components/ui';
import { NoticePlace } from '@/components/ui/Notices';
import { lazyView } from '@/components/ui/lazyView';
import { useHandedFile } from '@/hooks/useHandedFile';
import { useShareLink } from '@/hooks/useShareLink';
import { answered, useInvite, watchInvites } from '@/lib/link/invite';
import type { RzwebContext } from '@/lib/context/types';
import { whenIdle } from '@/lib/idle';
import { takeFocus } from '@/lib/panes';
import { getContext, hasArtifact, storageRefused } from '@/lib/rizin/contextList';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { arrived, navigate, useWay } from '@/lib/router';
import { toast } from '@/lib/toast';
import { downloadBytes } from '@/lib/utils/download';
import { useFileStore, useSettingsStore, useUIStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';

const OpenOptions = lazyView(() => import('@/components/file/OpenOptions').then(m => m.OpenOptions));
const OpenDialog = lazyView(() => import('@/components/file/OpenDialog').then(m => m.OpenDialog));
const FormatsDialog = lazyView(() => import('@/components/file/FormatsDialog').then(m => m.FormatsDialog));
const SharedProject = lazyView(() => import('@/components/online/SharedProject').then(m => m.SharedProject));
const SettingsDialog = lazyView(() => import('@/components/ui/SettingsDialog').then(m => m.SettingsDialog));
const ShortcutsDialog = lazyView(() => import('@/components/ui/ShortcutsDialog').then(m => m.ShortcutsDialog));
const ProblemDialog = lazyView(() => import('@/components/ui/ProblemReport').then(m => m.ProblemDialog));

export default function HomePage() {
  // set while the code of the workbench is on its way.
  const { next } = useWay();
  const { currentFile, setCurrentFile } = useFileStore();
  const { theme, density, noAnalysis, analysisDepth, setTheme, setDensity } = useSettingsStore();
  const settingsOpen = useUIStore(state => state.settingsDialogOpen);
  const shortcutsOpen = useUIStore(state => state.shortcutsDialogOpen);
  const { setSettingsDialogOpen, setShortcutsDialogOpen } = useUIStore.getState();
  const [problemOpen, setProblemOpen] = useState(false);
  const [formatsOpen, setFormatsOpen] = useState(false);

  const [temporary, setTemporary] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [again, setAgain] = useState<{ file: File; source: RzwebContext } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const exporting = useWork('Exporting projects');
  const [sampling, setSampling] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLButtonElement>(null);
  const storage = useRef<HTMLDetailsElement>(null);
  const { projects, cards, problem, refused, refresh } = useLibrary();

  // the options look inside the file, the field does not.
  const [found, setFound] = useState<{ file: File; what: string }>();
  const onFound = useCallback((what: string) => { if (file) setFound({ file, what }); }, [file]);
  const launch = useCallback((next: LoadedFile) => {
    setCurrentFile(next);
    navigate('/analyze');
  }, [setCurrentFile]);
  const files = useProjectFiles({ onOpen: launch, onAdded: refresh });

  const given = useRef<File>(undefined);
  const take = async (next: File) => {
    given.current = next;
    try {
      const known = holdsProjects(next);
      // the form is for the new file at once, a click that follows is not for the one before.
      const projects = typeof known === 'boolean' ? known : await known;
      if (given.current !== next) return;
      if (!projects) setFile(next);
      else if (page.current.closed) toast.error(page.current.closed);
      else void files.read(next);
    } catch (error) {
      toast.error(reasonOf(error));
    }
  };
  useHandedFile(file => void take(file));

  const [sharedHash, closeShared] = useShareLink();
  const { invite } = useInvite();
  useEffect(watchInvites, []);

  const resume = async (project: RzwebContext) => {
    if (opening) return;
    setOpening(project.id);
    try {
      const saved = await getContext(project.id);
      if (!saved) throw new Error('It was deleted in another window.');
      if (!await hasArtifact(saved.artifactHash)) throw new Error('The original file of this project is no longer stored.');
      launch(savedFile(saved));
    } catch (error) {
      toast.error('Unable to reopen that project. ' + reasonOf(error));
      refresh();
    } finally {
      setOpening(null);
    }
  };

  const pack = (chosen: RzwebContext[]) => exporting.run('Packing ' + (chosen.length === 1 ? chosen[0].name : chosen.length + ' projects'), async (signal, onProgress) => {
    const { exportLibrary, skippedText } = await import('@/lib/rizin/library');
    const { data, skipped } = await exportLibrary(chosen, { signal, onProgress });
    downloadBytes(data, 'rzweb-projects.zip');
    if (skipped.length) toast.warning(`${skipped.length} not exported`, { description: skippedText(skipped), duration: Infinity });
  }).catch(error => void toast.error(reasonOf(error)));

  // the sample is one of the files of the site. it is analyzed once, and then it is a project like any other.
  const trySample = async () => {
    setSampling(true);
    try {
      const { openSample } = await import('@/lib/sample');
      launch(await openSample(temporary || await storageRefused(), noAnalysis ? 0 : analysisDepth));
    } catch (error) {
      toast.error('The sample could not be opened. ' + reasonOf(error));
    } finally {
      setSampling(false);
    }
  };

  const closed = temporary ? 'A project file cannot be opened privately.' : files.busy ? 'A project file is being read.' : undefined;
  const page = useRef<Home>(null!);
  page.current = {
    closed, refused, projects: projects?.length ?? 0, exporting: exporting.busy, appearance: { theme, density },
    act: {
      open: () => picker.current?.click(), openProject: files.choose, exportAll: () => void pack(projects ?? []),
      appearance: change => { if (change.theme) setTheme(change.theme); if (change.density) setDensity(change.density); },
      storage: () => { storage.current!.open = true; storage.current!.scrollIntoView({ block: 'nearest' }); storage.current!.querySelector('summary')!.focus(); },
      settings: section => setSettingsDialogOpen(true, section), shortcuts: () => setShortcutsDialogOpen(true),
      formats: () => setFormatsOpen(true), problem: () => setProblemOpen(true), visit: address => window.open(address, '_blank', 'noopener'),
    },
  };
  useHomeKeys(command => {
    if (next) return;
    const { commandPaletteOpen, openPalette, closePalette } = useUIStore.getState();
    if (command !== 'search') page.current.act[command]();
    else if (commandPaletteOpen) closePalette();
    else openPalette();
  });
  const menus = useMemo(() => homeMenus(page.current).map(({ label }, i) => ({ label, entries: () => homeMenus(page.current)[i].entries() })), []);
  // the code for a file and of the workbench comes when nothing else is to do, or when there is a file.
  useEffect(() => {
    const load = () => void Promise.all([OpenOptions.load(), import('@/pages/AnalysisPage')]).catch(() => undefined);
    return file ? load() : whenIdle(load, 5000);
  }, [file]);
  // a dialog that was open in the workspace is not one of this page.
  useEffect(() => () => { setSettingsDialogOpen(false); setShortcutsDialogOpen(false); }, [setSettingsDialogOpen, setShortcutsDialogOpen]);

  if (next) return <FirstLoad name={currentFile?.name} size={currentFile?.size} phase="idle" cancel={() => { setCurrentFile(null); navigate('/'); refresh(); }} />;
  return (
    <div className="app-height flex flex-col bg-sheet text-ink">
      <HomeBar menus={menus}><HomeSearch projects={projects ?? []} menus={menus} onOpen={project => void resume(project)} /></HomeBar>
      <div className="relative flex min-h-0 flex-1 flex-col max-md:overflow-y-auto">
        <main className="max-md:flex-[1_0_auto] md:grid md:min-h-0 md:flex-1 md:grid-cols-[minmax(420px,476px)_minmax(0,1fr)]">
          <section aria-labelledby="open-title" data-pane="" className="relative flex flex-col gap-4 border-rule bg-chrome p-7 pb-5 max-md:border-b md:overflow-y-auto md:border-r md:pr-[18px] md:[scrollbar-gutter:stable] sm:max-md:grid sm:max-md:grid-cols-2 sm:max-md:content-start sm:max-md:gap-x-7 max-sm:p-4">
            <div className="grid grid-cols-1 content-start gap-4">
              <div>
                <h1 ref={arrived() ? takeFocus : undefined} id="open-title" tabIndex={-1} className="text-2xl font-semibold outline-none">Open a binary</h1>
                <p className="mt-1 max-w-[46ch] text-ink-2">RzWeb runs the Rizin engine inside this browser. Your files stay on this device.</p>
              </div>
              {invite && <div role="status" className="grid justify-items-start gap-2 border border-edge bg-sheet p-3">
                <p><span className="font-semibold">An AI client wants to work on a file.</span> Open the file here, and the page asks whether to link it. If it is open in another tab already, choose “Link an AI client” in the Tools menu there and paste the link.</p>
                <Button variant="outline" size="sm" onClick={() => { answered(); chooser.current?.focus(); }}>Refuse</Button>
              </div>}
              <DropField input={picker} file={file} found={found?.file === file ? found?.what : undefined} onFile={next => void take(next)} onClear={() => { given.current = undefined; setFile(null); setTimeout(() => chooser.current?.focus()); }} />
            </div>
            <div className="grid grid-cols-1 content-start gap-4">
              {file ? (
                <Suspense fallback={<Button className="justify-self-start" disabled>Analyze</Button>}>
                  <OpenOptions direct file={file} temporary={temporary} onTemporary={setTemporary} onOpen={launch} onLeft={refresh} onFound={onFound} />
                </Suspense>
              ) : <>
                <div className="flex flex-wrap gap-2">
                  <Button ref={chooser} onClick={() => picker.current?.click()}>Choose file</Button>
                  <Button variant="outline" disabled={!!closed} title={closed ?? 'Open a saved RzWeb project'} onClick={files.choose}>Open project</Button>
                  <Button variant="outline" loading={sampling} onClick={() => void trySample()}>Try a sample</Button>
                </div>
                <PrivateChoice checked={temporary} onChange={setTemporary} />
              </>}
              {files.view}
              {exporting.view}
            </div>
            {!file && <Reads showAll={() => setFormatsOpen(true)} />}
          </section>
          <Library projects={projects} cards={cards} problem={problem} refused={refused} refresh={refresh} opening={opening} exporting={exporting.busy} storage={storage}
            onOpen={project => void resume(project)} onExport={chosen => void pack(chosen)} onAgain={setAgain} onSample={() => void trySample()} />
        </main>
        <NoticePlace className="max-md:sticky max-md:bottom-0 max-md:z-30" />
        <HomeFoot showOffline={() => setSettingsDialogOpen(true, 'io')} />
      </div>
      <Suspense fallback={null}>
        {again && <OpenDialog {...again} onOpen={launch} onLeft={refresh} close={() => setAgain(null)} />}
        {sharedHash && <SharedProject key={sharedHash} hash={sharedHash} onOpen={(bundle, from) => void files.open(bundle, from)} close={closeShared} />}
        {settingsOpen && <SettingsDialog project={null} close={() => setSettingsDialogOpen(false)} />}
        {shortcutsOpen && <ShortcutsDialog close={() => setShortcutsDialogOpen(false)} />}
        {formatsOpen && <FormatsDialog close={() => setFormatsOpen(false)} />}
        {problemOpen && <ProblemDialog close={() => setProblemOpen(false)} />}
      </Suspense>
    </div>
  );
}

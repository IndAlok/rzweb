import { OpenDialog } from '@/components/file/OpenDialog';
import { OpenOptions } from '@/components/file/OpenOptions';
import { useProjectFiles } from '@/components/file/ProjectFiles';
import { ProjectStorage } from '@/components/file/ProjectStorage';
import { downloadBytes } from '@/lib/utils/download';
import { exportLibrary, filterProjects, originalOf, originText, parseTags, placeText, reasonOf, skippedText } from '@/lib/rizin/library';
import { useState, useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { askText, confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { useFileStore, useTabStore, useUIStore } from '@/stores';
import { savedFile, type LoadedFile } from '@/stores/fileStore';
import { forgetProjectSession } from '@/stores/sessionStore';
import { Button } from '@/components/ui';
import { SettingsDialog } from '@/components/ui/SettingsDialog';
import { FileDropZone } from '@/components/file';
import { formatSize, plainText } from '@/lib/utils/format';
import { getRizinVersion } from '@/lib/utils/version';
import { deleteContext, forkContext, updateContext, listContexts, type RzwebContext } from '@/lib/rizin';
import { hasArtifact } from '@/lib/rizin/contextStore';
import { Github, Moon, Sun, Terminal, Cpu, Lock, Code2, FolderOpen, Settings, Trash2 } from 'lucide-react';
import { useTheme } from '@/providers';

export default function HomePage() {
  const navigate = useNavigate();
  const { setCurrentFile, recentFiles, removeRecentFile, clearRecentFiles } = useFileStore();
  const { setTheme, resolvedTheme } = useTheme();
  const setSettingsDialogOpen = useUIStore(state => state.setSettingsDialogOpen);

  const [temporary, setTemporary] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [again, setAgain] = useState<{ file: File; source: RzwebContext } | null>(null);
  const [openingContextId, setOpeningContextId] = useState<string | null>(null);
  const [rizinVersion, setRizinVersion] = useState('...');
  const [filter, setFilter] = useState('');
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [contexts, setContexts] = useState<RzwebContext[]>([]);
  const [libraryProblem, setLibraryProblem] = useState('');
  const libraryRequests = useRef(0);
  const [storage, setStorage] = useState<StorageEstimate | null>(null);

  const refreshLibrary = useCallback(() => {
    // a browser can keep a storage request waiting without an answer.
    const slow = setTimeout(() => {
      setLibraryProblem('Saved projects are not loaded yet. The browser is waiting for their storage. Close other RzWeb windows if this goes on.');
    }, 4000);
    libraryRequests.current++;
    void listContexts().then(rows => {
      setContexts(rows);
      setLibraryProblem('');
    }, error => {
      setLibraryProblem('Saved projects could not be loaded. ' + reasonOf(error));
    }).finally(() => {
      clearTimeout(slow);
      libraryRequests.current--;
    });
    void navigator.storage?.estimate?.().then(setStorage).catch(() => setStorage(null));
  }, []);

  useEffect(() => {
    getRizinVersion().then(setRizinVersion);
    refreshLibrary();
  }, [refreshLibrary]);

  // the window that holds the storage can be closed at any time.
  useEffect(() => {
    if (!libraryProblem) return;
    const timer = setInterval(() => {
      if (!libraryRequests.current) refreshLibrary();
    }, 3000);
    return () => clearInterval(timer);
  }, [libraryProblem, refreshLibrary]);

  const launch = useCallback((next: LoadedFile) => {
    setCurrentFile(next);
    navigate('/analyze');
  }, [navigate, setCurrentFile]);
  const projects = useProjectFiles({ onOpen: launch, onAdded: refreshLibrary });

  const resumeContext = useCallback(async (ctx: RzwebContext) => {
    setOpeningContextId(ctx.id);
    try {
      if (!await hasArtifact(ctx.artifactHash)) throw new Error('The original file of this project is no longer stored.');
      launch(savedFile(ctx));
    } catch (error) {
      toast.error('Unable to reopen that context. ' + reasonOf(error));
      refreshLibrary();
    } finally {
      setOpeningContextId(null);
    }
  }, [launch, refreshLibrary]);

  const handleDeleteContext = useCallback(async ({ id, name }: RzwebContext) => {
    if (!await confirmed('Delete this context and its snapshots?', { accept: 'Delete', danger: true, text: 'The binary stays if another context still uses it.' })) return;
    try {
      await deleteContext(id);
      forgetProjectSession(id);
      useTabStore.getState().closeTab(id);
      if (!contexts.some(ctx => ctx.id !== id && ctx.name === name)) removeRecentFile(name);
      refreshLibrary();
    } catch (error) {
      toast.error('Unable to delete that context. ' + reasonOf(error));
    }
  }, [refreshLibrary, contexts, removeRecentFile]);

  const filtered = filterProjects(contexts, filter, archived);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 8));
  const currentPage = Math.min(page, pageCount - 1);
  const changeProject = async (id: string, patch: Parameters<typeof updateContext>[1]) => {
    try {
      await updateContext(id, patch);
      refreshLibrary();
    } catch (error) { toast.error(reasonOf(error)); }
  };

  const formatHash = useCallback((hash: string) => `${hash.slice(0, 12)}...${hash.slice(-6)}`, []);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="flex h-12 items-center justify-between border-b border-border bg-card px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <Terminal className="h-5 w-5 text-primary" />
          <span className="font-mono font-bold text-primary">RzWeb</span>
          <span className="text-[10px] font-mono text-muted-foreground">v{rizinVersion}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'rizin-light' : 'rizin-dark')}
            title="Toggle light / dark"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
          <Button variant="ghost" size="icon" title="Settings" onClick={() => setSettingsDialogOpen(true)}>
            <Settings className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" asChild>
            <a href="https://github.com/IndAlok/rzweb" target="_blank" rel="noopener noreferrer" title="RzWeb on GitHub">
              <Github className="h-4 w-4" />
            </a>
          </Button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-3 sm:p-6">
        <div className="w-full max-w-2xl">
          <div className="mb-6 text-center sm:mb-8">
            <div className="overflow-x-auto">
              <pre
                aria-label="RzWeb"
                className="inline-block min-w-max text-[9px] leading-none text-primary sm:text-sm font-mono"
              >
{` ____         __        __         _     
|  _ \\   ____ \\ \\      / /   ___  | |__  
| |_) | |_  /  \\ \\ /\\ / /   / _ \\ | '_ \\ 
|  _ <   / /    \\ V  V /   |  __/ | |_) |
|_| \\_\\ /___|    \\_/\\_/     \\___| |_.__/`}
              </pre>
            </div>
            <p className="mt-4 text-sm font-mono text-foreground/80">
              Browser-Based Reverse Engineering
            </p>
            <p className="mx-auto mt-2 max-w-md text-xs font-mono text-muted-foreground">
              Analyze binaries in your browser. Files stay on this device unless you use hosted MCP.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-card p-4 sm:p-6">
            <FileDropZone
              onFileSelect={setFile}
              selectedFile={file}
              onClear={() => setFile(null)}
            />

            {!window.isSecureContext && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                Files cannot be opened here because this address is not secure. Open the site over HTTPS or on localhost.
              </p>
            )}
            {storage?.usage != null && storage.quota != null && (
              <p className="mt-2 text-xs text-muted-foreground">Site storage estimate · {formatSize(storage.usage)} used of {formatSize(storage.quota)}</p>
            )}
            <OpenOptions file={file} temporary={temporary} onTemporary={setTemporary} onOpen={launch}>
              <Button variant="outline" disabled={temporary || projects.busy} onClick={projects.choose} title="Open a saved RzWeb project">
                <FolderOpen className="mr-1.5 h-4 w-4" />
                Open Project
              </Button>
            </OpenOptions>
            {projects.view}
            {again && <OpenDialog {...again} onOpen={launch} onClose={() => setAgain(null)} />}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:mt-6 sm:grid-cols-3 sm:gap-4">
            <div className="flex items-center justify-center gap-2 rounded border border-border/50 bg-card/40 px-3 py-2 text-xs font-mono text-muted-foreground sm:justify-start sm:border-0 sm:bg-transparent sm:px-0 sm:py-0">
              <Cpu className="h-4 w-4 text-primary" />
              <span>WASM Powered</span>
            </div>
            <div className="flex items-center justify-center gap-2 rounded border border-border/50 bg-card/40 px-3 py-2 text-xs font-mono text-muted-foreground sm:justify-start sm:border-0 sm:bg-transparent sm:px-0 sm:py-0">
              <Lock className="h-4 w-4 text-primary" />
              <span>Local by default</span>
            </div>
            <div className="flex items-center justify-center gap-2 rounded border border-border/50 bg-card/40 px-3 py-2 text-xs font-mono text-muted-foreground sm:justify-start sm:border-0 sm:bg-transparent sm:px-0 sm:py-0">
              <Code2 className="h-4 w-4 text-primary" />
              <span>Full CLI Access</span>
            </div>
          </div>

          <ProjectStorage onChange={refreshLibrary} />
          {libraryProblem && (
            <div role="alert" className="mt-6 flex items-center justify-between gap-3 rounded border border-destructive/50 p-3 text-xs">
              <span>{libraryProblem}</span>
              <Button size="sm" variant="outline" onClick={refreshLibrary}>Retry</Button>
            </div>
          )}
          {contexts.length > 0 && (
            <div className="mt-6 rounded border border-border bg-card/50 p-3">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-[10px] font-mono text-muted-foreground">CONTEXTS:</p>
                <p className="text-[10px] font-mono text-muted-foreground">
                  Click a name to resume
                </p>
              </div>
              <input
                aria-label="Search projects"
                placeholder="Filter by name, tag or file hash"
                className="mb-2 w-full rounded border border-border bg-background px-3 py-2 text-xs"
                value={filter}
                onChange={event => { setFilter(event.target.value); setPage(0); }}
              />
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                <Button size="sm" variant="outline" onClick={() => { setArchived(!archived); setPage(0); }}>
                  {archived ? 'Show active' : 'Show archived'}
                </Button>
                <span>{filtered.length} {archived ? 'archived' : 'active'}</span>
                <Button size="sm" variant="outline" disabled={exporting || !filtered.length}
                  title="Export all matching project heads. Extract the ZIP to open individual files."
                  onClick={async () => {
                    setExporting(true);
                    try {
                      const { data, skipped } = await exportLibrary(filtered);
                      downloadBytes(data, 'rzweb-projects.zip');
                      if (skipped.length) toast.warning(`${skipped.length} not exported`,
                        { description: skippedText(skipped), duration: Infinity });
                    }
                    catch (error) { toast.error(reasonOf(error)); }
                    finally { setExporting(false); }
                  }}>{exporting ? 'Packing…' : 'Export matches'}</Button>
                <Button size="sm" variant="ghost" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous</Button>
                {currentPage + 1}/{pageCount}
                <Button size="sm" variant="ghost" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</Button>
              </div>
              <div className="max-h-96 space-y-2 overflow-auto">
                {filtered.slice(currentPage * 8, currentPage * 8 + 8).map(ctx => {
                  const isOpening = openingContextId === ctx.id;
                  return (
                    <div
                      key={ctx.id}
                      className="flex w-full flex-wrap items-center gap-2 rounded border border-border/60 bg-background/40 px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => void resumeContext(ctx)}
                        disabled={isOpening}
                        className="min-w-36 flex-1 text-left transition hover:text-primary disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <div className="truncate text-xs font-mono text-foreground">{ctx.pinned && '★ '}{ctx.name}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-mono text-muted-foreground">
                          <span>{formatSize(ctx.fileSize)}</span>
                          <span>{formatHash(ctx.artifactHash)}</span>
                          {originText(ctx) && <span className="[overflow-wrap:anywhere]">{plainText(originText(ctx)!)}</span>}
                          {placeText(ctx) && <span>{placeText(ctx)}</span>}
                          {ctx.tags?.map(tag => <span className="text-primary" key={tag}>#{tag}</span>)}
                          <span>{new Date(ctx.updatedAt).toLocaleDateString()}</span>
                        </div>
                        {ctx.job === 'analyzing' && <p className="mt-1 text-[10px] text-warning">Analysis is running in another window.</p>}
                        {ctx.job !== 'analyzing' && ctx.jobDetail && <p className="mt-1 text-[10px] text-destructive [overflow-wrap:anywhere]">{ctx.jobDetail}</p>}
                      </button>
                      <select aria-label={`Organize ${ctx.name}`} className="max-w-24 rounded border bg-background p-1 text-xs" value=""
                        onChange={async event => {
                          const action = event.target.value;
                          if (action === 'pin') void changeProject(ctx.id, { pinned: !ctx.pinned });
                          if (action === 'archive') void changeProject(ctx.id, { archived: !ctx.archived });
                          if (action === 'again') originalOf(ctx).then(file => setAgain({ file, source: ctx }), error => toast.error(reasonOf(error)));
                          if (action === 'tags') {
                            const tags = await askText('Tags separated by commas', { value: ctx.tags?.join(', ') ?? '' });
                            if (tags !== null) void changeProject(ctx.id, { tags: parseTags(tags) });
                          }
                        }}>
                        <option value="">Organize</option>
                        <option value="pin">{ctx.pinned ? 'Unpin' : 'Pin'}</option>
                        <option value="tags">Edit tags</option>
                        <option value="archive">{ctx.archived ? 'Unarchive' : 'Archive'}</option>
                        <option value="again">Open in another way</option>
                      </select>
                      <Button variant="ghost" size="sm" onClick={async () => {
                        const name = (await askText('Project name', { accept: 'Rename', value: ctx.name }))?.trim();
                        if (!name) return;
                        try {
                          await updateContext(ctx.id, { name });
                          refreshLibrary();
                        } catch (error) { toast.error('Unable to rename project. ' + reasonOf(error)); }
                      }}>Rename</Button>
                      <Button variant="ghost" size="sm" onClick={async () => {
                        try {
                          if (!(await forkContext(ctx.id))) throw new Error('The project or its original file is no longer stored.');
                          refreshLibrary();
                        } catch (error) { toast.error('Unable to fork project. ' + reasonOf(error)); }
                      }}>Fork</Button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteContext(ctx)}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:text-destructive"
                        title="Delete context"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {recentFiles.length > 0 && (
            <div className="mt-4 rounded border border-border bg-card/50 p-3">
              <div className="mb-2 flex items-center justify-between text-[10px] font-mono text-muted-foreground">
                <p>RECENT:</p>
                <button type="button" aria-label="Clear recent files" className="hover:text-foreground" onClick={clearRecentFiles}>Clear</button>
              </div>
              <div className="space-y-1">
                {recentFiles.slice(0, 3).map((recentFile) => (
                  <div key={`${recentFile.name}-${recentFile.loadedAt}`} className="flex justify-between text-xs font-mono">
                    <span className="max-w-[200px] truncate text-foreground">{recentFile.name}</span>
                    <span className="text-muted-foreground">{formatSize(recentFile.size)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="border-t border-border bg-card px-4 py-3 sm:px-6">
        <div className="flex items-center justify-center gap-4 text-[10px] font-mono text-muted-foreground">
          <span>
            by{' '}
            <a href="https://github.com/IndAlok" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
              IndAlok
            </a>
          </span>
          <span className="text-border">|</span>
          <span>
            powered by{' '}
            <a href="https://rizin.re" target="_blank" rel="noopener noreferrer" className="hover:text-primary">
              Rizin
            </a>
          </span>
          <span className="text-border">|</span>
          <span>
            <a href="https://snyk.io" target="_blank" rel="noopener noreferrer" className="hover:text-primary">
              Secured with Snyk
            </a>
          </span>
        </div>
        <p className="mt-1.5 text-center text-[10px] font-mono text-muted-foreground">
          <a href="https://www.simafri.com/en/" target="_blank" rel="noopener noreferrer" className="hover:text-primary">
            Hosting sponsored by Simafri (managed VPS)
          </a>
        </p>
      </footer>
      <SettingsDialog project={null} />
    </div>
  );
}

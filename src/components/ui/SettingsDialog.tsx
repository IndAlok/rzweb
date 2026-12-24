import { Dialog, DialogContent, DialogHeader, DialogTitle, Tabs, TabsList, TabsTrigger, TabsContent, ScrollArea, Button, Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui';
import { resetLayout, useUIStore, useSettingsStore } from '@/stores';
import { useTheme } from '@/providers';
import { EngineSettings } from './EngineSettings';
import { ExtensionSettings } from './ExtensionSettings';
import { LegacyCache } from './LegacyCache';
import { StorageLimits } from './StorageLimits';
import { RuntimeReport } from './RuntimeReport';
import { InstallationSettings } from './InstallationSettings';
import { Cpu, Settings, Monitor, Terminal, Database, Sliders, SlidersHorizontal, Laptop, Check } from 'lucide-react';
import { toast } from 'sonner';
import { getCachedVersions, clearCache, type RizinInstance } from '@/lib/rizin';
import { cn } from '@/lib/utils';
import { THEMES } from '@/lib/themes';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';
import { useState, useEffect } from 'react';

const Scope = ({ children }: { children: string }) => <p className="mb-4 text-xs text-muted-foreground">{children}</p>;

export function SettingsDialog({ project }: { project: { rizin: RizinInstance; name: string } | null }) {
  const { settingsDialogOpen, setSettingsDialogOpen } = useUIStore();
  const { 
    terminalFontSize, setTerminalFontSize, 
    terminalScrollback, setTerminalScrollback,
    terminalAutocompleteMinChars, setTerminalAutocompleteMinChars,
    terminalAutocompleteMaxResults, setTerminalAutocompleteMaxResults,
    terminalHistory, setTerminalHistory,
    terminalScreenReader, setTerminalScreenReader,
    ioCache, setIoCache,
    analysisDepth, setAnalysisDepth,
    maxOutputSizeMb, setMaxOutputSizeMb,
    noAnalysis, setNoAnalysis,
    showLineNumbers, setShowLineNumbers,
    resetSettings
  } = useSettingsStore();
  const { theme, setTheme } = useTheme();
  const [versions, setVersions] = useState<string[]>([]);

  useEffect(() => {
    if (settingsDialogOpen) void getCachedVersions().then(setVersions);
  }, [settingsDialogOpen]);

  return (
    <Dialog open={settingsDialogOpen} onOpenChange={setSettingsDialogOpen}>
      <DialogContent className="flex h-[min(92vh,640px)] w-[calc(100vw-1rem)] max-w-3xl flex-col overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border p-4 sm:p-6">
          <DialogTitle className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-primary" />
            Settings
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-1 overflow-hidden">
          <Tabs defaultValue="general" className="flex h-full w-full flex-col md:flex-row">
            <TabsList aria-label="Settings" className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-none border-b border-border bg-muted/30 p-2 md:h-full md:w-52 md:flex-col md:items-stretch md:justify-start md:overflow-visible md:border-b-0 md:border-r md:p-2">
              <TabsTrigger value="general" className="h-9 shrink-0 justify-start gap-2">
                <Monitor className="h-4 w-4" /> General
              </TabsTrigger>
              <TabsTrigger value="terminal" className="h-9 shrink-0 justify-start gap-2">
                <Terminal className="h-4 w-4" /> Terminal
              </TabsTrigger>
              <TabsTrigger value="analysis" className="h-9 shrink-0 justify-start gap-2">
                <Sliders className="h-4 w-4" /> Analysis
              </TabsTrigger>
              <TabsTrigger value="io" className="h-9 shrink-0 justify-start gap-2">
                <Database className="h-4 w-4" /> I/O & Storage
              </TabsTrigger>
              <TabsTrigger value="runtime" className="h-9 shrink-0 justify-start gap-2">
                <Cpu className="h-4 w-4" /> Runtime
              </TabsTrigger>
              <TabsTrigger value="engine" className="h-9 shrink-0 justify-start gap-2">
                <SlidersHorizontal className="h-4 w-4" /> Engine
              </TabsTrigger>
            </TabsList>

            <div className="flex-1 overflow-hidden">
              {/* its inner box is a table, which grows with a long line. */}
              <ScrollArea className="h-full [&>[data-radix-scroll-area-viewport]>div]:!block">
                <div className="space-y-6 p-4 sm:p-6">
                  <TabsContent value="runtime" className="m-0">
                    <RuntimeReport />
                  </TabsContent>
                  <TabsContent value="engine" className="m-0">
                    {project ? <EngineSettings {...project} />
                      : <p className="text-xs text-muted-foreground">Open a file to see the settings that Rizin uses for it.</p>}
                  </TabsContent>
                  <TabsContent value="general" className="m-0 space-y-4">
                    <Scope>Kept in this browser, for every file.</Scope>
                    <section>
                      <h4 className="text-sm font-semibold mb-1">Theme</h4>
                      <p className="mb-3 text-[10px] text-muted-foreground">
                        Applies across every view, including the terminal.
                      </p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <button
                          type="button"
                          onClick={() => setTheme('system')}
                          className={cn(
                            'flex flex-col gap-2 rounded-lg border p-2 text-left transition',
                            theme === 'system' ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-primary/50'
                          )}
                        >
                          <div className="relative flex h-11 w-full overflow-hidden rounded-md border border-border/50">
                            <div className="w-1/2 bg-white" />
                            <div className="w-1/2 bg-[#0f1521]" />
                            <Laptop className="absolute inset-0 m-auto h-4 w-4 text-muted-foreground" />
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium">System</span>
                            {theme === 'system' && <Check className="h-3.5 w-3.5 text-primary" />}
                          </div>
                        </button>

                        {THEMES.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setTheme(t.id)}
                            className={cn(
                              'flex flex-col gap-2 rounded-lg border p-2 text-left transition',
                              theme === t.id ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-primary/50'
                            )}
                          >
                            <div
                              className="relative h-11 w-full overflow-hidden rounded-md border border-border/50"
                              style={{ background: t.swatch.bg }}
                            >
                              <span className="absolute left-2 top-2 h-2.5 w-2.5 rounded-full" style={{ background: t.swatch.primary }} />
                              <span className="absolute left-[1.35rem] top-2 h-2.5 w-2.5 rounded-full" style={{ background: t.swatch.accent }} />
                              <span className="absolute bottom-1.5 left-2 right-2 h-2 rounded" style={{ background: t.swatch.surface }} />
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium">{t.name}</span>
                              {theme === t.id && <Check className="h-3.5 w-3.5 text-primary" />}
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                    <ExtensionSettings />
                    <section className="space-y-3 border-t border-border pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium">Layout</p>
                          <p className="text-[10px] text-muted-foreground">
                            Shows the function list and one pane in the open tab, in their first sizes.
                          </p>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => {
                          resetLayout();
                          toast.success('Layout reset');
                        }}>Reset layout</Button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium">Preferences</p>
                          <p className="text-[10px] text-muted-foreground">
                            Projects, scripts, allowed extensions and command history are kept.
                          </p>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => {
                          if (!window.confirm('Reset the theme and every setting under Terminal, Analysis and I/O & Storage to its default? Projects, scripts, allowed extensions and command history are kept.')) return;
                          resetSettings();
                          toast.success('Preferences reset');
                        }}>Reset preferences</Button>
                      </div>
                    </section>
                  </TabsContent>

                  <TabsContent value="terminal" className="m-0 space-y-4">
                    <Scope>Kept in this browser, for every file.</Scope>
                    <section className="space-y-4">
                      <div className="flex items-center justify-between">
                        <label htmlFor="terminal-font-size" className="text-sm font-medium">Font Size</label>
                        <Select value={terminalFontSize.toString()} onValueChange={(v) => setTerminalFontSize(parseInt(v))}>
                          <SelectTrigger id="terminal-font-size" className="w-24 h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[10, 11, 12, 14, 16, 18].map(s => (
                              <SelectItem key={s} value={s.toString()}>{s}px</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center justify-between">
                        <label htmlFor="terminal-scrollback" className="text-sm font-medium">Scrollback Lines</label>
                        <Select value={terminalScrollback.toString()} onValueChange={(v) => setTerminalScrollback(parseInt(v))}>
                          <SelectTrigger id="terminal-scrollback" className="w-24 h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[1000, 5000, 10000, 50000].map(s => (
                              <SelectItem key={s} value={s.toString()}>{s.toLocaleString()}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <label htmlFor="terminal-min-chars" className="text-sm font-medium">Autocomplete Min Chars</label>
                          <p className="text-[10px] text-muted-foreground">
                            Live suggestions appear after this many typed characters. Tab can still request completion earlier.
                          </p>
                        </div>
                        <Select value={terminalAutocompleteMinChars.toString()} onValueChange={(v) => setTerminalAutocompleteMinChars(parseInt(v))}>
                          <SelectTrigger id="terminal-min-chars" className="w-24 h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[1, 2, 3, 4, 5, 6, 8, 10].map(value => (
                              <SelectItem key={value} value={value.toString()}>{value}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <label htmlFor="terminal-max-results" className="text-sm font-medium">Max Results Returned</label>
                          <p className="text-[10px] text-muted-foreground">
                            Caps the terminal autocomplete list. Fewer matches may appear when fewer commands match what you typed.
                          </p>
                        </div>
                        <Select value={terminalAutocompleteMaxResults.toString()} onValueChange={(v) => setTerminalAutocompleteMaxResults(parseInt(v))}>
                          <SelectTrigger id="terminal-max-results" className="w-24 h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[5, 8, 12, 16, 20, 30, 50, 100].map(value => (
                              <SelectItem key={value} value={value.toString()}>{value}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <div className="space-y-0.5">
                          <label htmlFor="terminal-history" className="text-sm font-medium">Command History</label>
                          <p className="text-[10px] text-muted-foreground">
                            Keep a list for each project, or one list for all of them. Private tabs keep theirs in memory only.
                          </p>
                        </div>
                        <Select value={terminalHistory} onValueChange={(v) => setTerminalHistory(v as typeof terminalHistory)}>
                          <SelectTrigger id="terminal-history" className="w-32 h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="project">Per project</SelectItem>
                            <SelectItem value="shared">One list</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <div className="space-y-0.5">
                          <label htmlFor="terminal-screen-reader" className="text-sm font-medium">Screen Reader Mode</label>
                          <p className="text-[10px] text-muted-foreground">
                            Exposes the terminal text to screen readers. Long output takes more time to print.
                          </p>
                        </div>
                        <input
                          id="terminal-screen-reader"
                          type="checkbox"
                          checked={terminalScreenReader}
                          onChange={(e) => setTerminalScreenReader(e.target.checked)}
                          className="h-4 w-4 rounded border-border"
                        />
                      </div>
                    </section>
                  </TabsContent>

                  <TabsContent value="analysis" className="m-0 space-y-4">
                    <Scope>Kept in this browser. They count when a file is opened. The Engine tab has the settings of the open project.</Scope>
                    <section className="space-y-4">
                      <div>
                        <label htmlFor="analysis-level" className="text-sm font-medium block mb-2">Analysis Level</label>
                        <Select value={analysisDepth.toString()} onValueChange={(v) => setAnalysisDepth(parseInt(v))}>
                          <SelectTrigger id="analysis-level" className="h-auto w-full whitespace-normal text-left [&>span]:line-clamp-none">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {stages.map((id, i) => (
                              <SelectItem key={id} value={(i + 1).toString()}>
                                <div className="flex flex-col">
                                  <span className="font-medium">{depths[id].name} ({id})</span>
                                  <span className="text-xs text-muted-foreground">
                                    {depths[id].cost} {i ? 'Adds' : 'Finds'} {depths[id].adds}.
                                  </span>
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground mt-2">
                          Runs when a file is opened for the first time. An open project goes deeper with Run analysis in its toolbar.
                        </p>
                      </div>
                      <div>
                        <label htmlFor="max-output" className="text-sm font-medium block mb-2">Max Command Output</label>
                        <Select value={maxOutputSizeMb.toString()} onValueChange={(v) => setMaxOutputSizeMb(parseInt(v))}>
                          <SelectTrigger id="max-output" className="w-full h-10">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[4, 8, 16, 32, 64].map(size => (
                              <SelectItem key={size} value={size.toString()}>
                                {size} MB
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground mt-2">
                          Larger values keep more output for huge binaries and long listings, but use more browser memory.
                        </p>
                      </div>
                    </section>
                  </TabsContent>

                  <TabsContent value="io" className="m-0 space-y-4">
                    <Scope>Kept in this browser. The cache and the analysis switch count when a file is opened.</Scope>
                    <section className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <label htmlFor="io-cache" className="text-sm font-medium">Enable I/O Cache</label>
                          <p className="text-[10px] text-muted-foreground">
                            Stages Rizin writes in memory before commit.
                          </p>
                        </div>
                        <input 
                          id="io-cache"
                          type="checkbox" 
                          checked={ioCache} 
                          onChange={(e) => setIoCache(e.target.checked)}
                          className="h-4 w-4 rounded border-border"
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <label htmlFor="skip-analysis" className="text-sm font-medium">Skip Auto-Analysis</label>
                          <p className="text-[10px] text-muted-foreground">
                            Open binaries without running analysis. Use for quick inspection.
                          </p>
                        </div>
                        <input 
                          id="skip-analysis"
                          type="checkbox" 
                          checked={noAnalysis} 
                          onChange={(e) => setNoAnalysis(e.target.checked)}
                          className="h-4 w-4 rounded border-border"
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <label htmlFor="line-numbers" className="text-sm font-medium">Show Line Numbers</label>
                          <p className="text-[10px] text-muted-foreground">
                            Display address column in disassembly view.
                          </p>
                        </div>
                        <input 
                          id="line-numbers"
                          type="checkbox" 
                          checked={showLineNumbers} 
                          onChange={(e) => setShowLineNumbers(e.target.checked)}
                          className="h-4 w-4 rounded border-border"
                        />
                      </div>
                      {versions.length > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                          <div>
                            <p className="text-sm font-medium">Offline installation</p>
                            <p className="text-xs text-muted-foreground">{versions.join(', ')}</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {import.meta.env.VITE_RIZIN_MANIFEST_SHA256 && (
                              <Button size="sm" variant="outline" asChild>
                                <a href="/offline-recovery.html" target="_blank" rel="noopener">Offline recovery</a>
                              </Button>
                            )}
                            <Button size="sm" variant="outline" onClick={async () => {
                              if (!window.confirm('Remove the offline app and runtime from this site? Save your work first. You will need the server to reopen the app. Saved projects will remain.')) return;
                              try {
                                await clearCache();
                                setVersions(await getCachedVersions());
                                toast.success('Removed the offline installation.');
                              } catch (error) { toast.error(String(error)); }
                            }}>Remove offline files</Button>
                          </div>
                        </div>
                      )}
                      <InstallationSettings versions={versions} onChange={setVersions} />
                      <StorageLimits />
                      <LegacyCache />
                    </section>
                  </TabsContent>
                </div>
              </ScrollArea>
            </div>
          </Tabs>
        </div>

        <div className="shrink-0 border-t border-border bg-muted/30 p-4 flex justify-end">
          <Button onClick={() => setSettingsDialogOpen(false)}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

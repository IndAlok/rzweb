import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Button, Dialog, DialogPanel, Input, ScrollArea, Select, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { useMedia } from '@/hooks/useMedia';
import { codeSizes, densities, type Density } from '@/lib/appearance';
import { clearCache, getCachedVersions, type RizinInstance } from '@/lib/rizin';
import { fontProblem } from '@/lib/fonts';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { setting, settingsNamed, settingsPages } from '@/lib/settingNames';
import { systemTheme, THEMES, type ThemeId } from '@/lib/themes';
import { confirmed } from '@/lib/ask';
import { composes } from '@/lib/shortcuts';
import { VIEWS, type FirstView } from '@/lib/views';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { resetLayout, useScriptStore, useSettingsStore, useUIStore } from '@/stores';
import { defaultSettings as usual } from '@/stores/settingsStore';
import { keepsSettings } from '@/stores/siteStorage';
import { OnlineSettings } from '@/components/online/OnlineSettings';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';
import { EngineSettings } from './EngineSettings';
import { ExtensionSettings } from './ExtensionSettings';
import { InstallationSettings } from './InstallationSettings';
import { lazyView } from './lazyView';
import { LegacyCache } from './LegacyCache';
import { RuntimeReport } from './RuntimeReport';
import { ResetSetting, SettingRow } from './SettingRow';
import { StorageLimits } from './StorageLimits';

const AssistantSettings = lazyView(() => import('@/components/assistant/AssistantSettings').then(m => m.AssistantSettings));

const Scope = ({ files = '', children = '' }: { files?: string; children?: string }) => (
  <p className="pb-2 text-ink-2">
    {keepsSettings() ? `Kept in this browser${files}. ` : 'This browser saves nothing for this site. Changes apply until you close this page. '}{children}
  </p>
);

function Choice<T extends string | number>({ id, label, hint, value, usual, options, onChange }: {
  id: string;
  label: string;
  hint?: string;
  value: T;
  usual: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  const reset = value !== usual && <ResetSetting id={id} label={label} to={options.find(([option]) => option === usual)![1]} run={() => onChange(usual)} />;
  return (
    <SettingRow id={id} label={label} hint={hint} reset={reset}>
      <Select id={id} className="sm w-36" aria-describedby={hint && id + '-hint'} value={value}
        onChange={({ target }) => onChange(options[target.selectedIndex][0])}>
        {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </Select>
    </SettingRow>
  );
}

function Switch({ id, label, hint, checked, usual, onChange }: { id: string; label: string; hint?: string; checked: boolean; usual: boolean; onChange: (on: boolean) => void }) {
  return (
    <SettingRow id={id} label={label} hint={hint}
      reset={checked !== usual && <ResetSetting id={id} label={label} to={usual ? 'on' : 'off'} run={() => onChange(usual)} />}>
      <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" aria-describedby={id + '-hint'} checked={checked}
        onChange={({ target }) => onChange(target.checked)} />
    </SettingRow>
  );
}

// three lines of a listing in the colours of the theme.
function Sample({ theme, className }: { theme: ThemeId; className?: string }) {
  const address = (text: string) => <span className="text-ink-3">{text} </span>;
  return (
    <span data-theme={theme} aria-hidden="true" className={cn('block overflow-hidden whitespace-pre bg-sheet px-2 py-1 font-mono text-2xs text-ink', className)}>
      <span className="block">{address('c7a0')}push rbp</span>
      <span className="block">{address('c7a4')}<span className="text-flow">call</span> <span className="text-func">inflate</span></span>
      <span className="block">{address('c7a9')}mov  eax, <span className="text-data">0x2</span></span>
    </span>
  );
}

function ThemePicker() {
  const theme = useSettingsStore(state => state.theme);
  const setTheme = useSettingsStore(state => state.setTheme);
  const contrast = useMedia('(prefers-contrast: more)');
  const tiles: { id: typeof theme; name: string; sample: ReactNode }[] = [
    { id: 'system', name: 'System', sample: (
      <span className="grid grid-cols-2">
        <Sample theme={systemTheme(false, contrast)} />
        <Sample theme={systemTheme(true, contrast)} />
      </span>
    ) },
    ...THEMES.map(({ id, name }) => ({ id, name, sample: <Sample theme={id} /> })),
  ];
  return (
    <fieldset className="pb-3">
      <legend className="w-full pb-1.5">{setting('theme').label}</legend>
      {theme !== usual.theme && <div className="-mt-7 mb-1 flex justify-end"><ResetSetting {...setting('theme')} to="System" run={() => setTheme(usual.theme)} /></div>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {tiles.map(({ id, name, sample }) => (
          <label key={id} className={cn('relative block cursor-default overflow-hidden rounded border border-edge hover:border-ink',
            'focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink', theme === id && 'border-ink')}>
            <input type="radio" id={theme === id ? 'theme' : undefined} name="theme" value={id} checked={theme === id} onChange={() => setTheme(id)} className="sr-only left-2 top-2" />
            {sample}
            <span data-selected={theme === id || undefined} className={cn('block border-t border-rule px-2 py-0.5 text-xs', theme === id && 'bg-ink text-sheet')}>{name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CodeFont() {
  const codeFont = useSettingsStore(state => state.codeFont);
  const setCodeFont = useSettingsStore(state => state.setCodeFont);
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? codeFont;
  const problem = fontProblem(codeFont);
  const save = (font = name.trim()) => { setTyped(null); setCodeFont(font); };
  return (
    <SettingRow {...setting('code-font')} reset={codeFont && <ResetSetting {...setting('code-font')} to="JetBrains Mono" run={() => save('')} />}>
      <div className="w-36 shrink-0">
        <Input id="code-font" className="sm" autoComplete="off" spellCheck={false} placeholder="JetBrains Mono" aria-describedby="code-font-hint code-font-problem"
          value={name} onChange={({ target }) => setTyped(target.value)} onBlur={() => save()} onKeyDown={event => { if (event.key === 'Enter' && !composes(event.nativeEvent)) save(); }} />
        <p id="code-font-problem" role="status" className="pt-1 text-xs text-danger">{problem}</p>
      </div>
    </SettingRow>
  );
}

const densityNames: Record<Density, string> = { compact: 'Compact', normal: 'Normal', large: 'Large' };

interface SettingsProps { project: { rizin: RizinInstance; name: string } | null }

function OpenSettings({ project }: SettingsProps) {
  const settingsPage = useUIStore(state => state.settingsPage);
  const settingsRow = useUIStore(state => state.settingsRow);
  const { setSettingsDialogOpen } = useUIStore.getState();
  const settings = useSettingsStore();
  const starters = useScriptStore(state => state.scripts).filter(({ name }) => !name.endsWith('.js'));
  const [versions, setVersions] = useState<string[]>([]);
  const wide = useMedia('(min-width: 700px)');
  const [page, setPage] = useState(settingsPage);
  const [query, setQuery] = useState('');
  const found = query.trim() ? settingsNamed(query) : null;
  const show = (id: string, row?: string) => {
    flushSync(() => { setPage(id); setQuery(''); });
    if (!row) return;
    const control = document.getElementById(row);
    control?.scrollIntoView({ block: 'center' });
    control?.focus();
  };

  useEffect(() => { void getCachedVersions().then(setVersions); }, []);

  const [tabs, setTabs] = useState<HTMLElement | null>(null);
  // a phone has no room for all of them.
  useEffect(() => { tabs?.querySelector('[data-state=active]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [tabs, page, wide]);

  const removeOffline = async () => {
    if (!await confirmed('Remove the offline app and its engine from this site?', {
      accept: 'Remove', danger: true, text: 'Save your work first. You will need the server to reopen the app. Saved projects will remain.',
    })) return;
    try {
      await clearCache();
      setVersions(await getCachedVersions());
      toast.success('Removed the offline installation.');
    } catch (error) { toast.error('Offline installation not removed', { description: reasonOf(error) }); }
  };

  // the control that the search led to is only there when the dialog is.
  const wanted = useMemo(() => ({ get current() { return settingsRow ? document.getElementById(settingsRow) : null; } }), [settingsRow]);
  const pane = (id: string, children: ReactNode) => <TabsContent value={id} className="p-5 pt-4">{children}</TabsContent>;

  return (
    <Dialog open onOpenChange={setSettingsDialogOpen}>
      <DialogPanel title="Settings" width="lg" tall focusFirst={wanted} className="flex flex-col overflow-hidden px-0 pb-0 pt-0">
        <Tabs value={found ? '' : page} onValueChange={id => show(id)} activationMode={found ? 'manual' : 'automatic'} orientation={wide ? 'vertical' : 'horizontal'}
          className="grid min-h-0 flex-1 border-t border-rule max-sm:grid-rows-[auto_auto_1fr] sm:grid-cols-[176px_1fr] sm:grid-rows-[auto_1fr]">
          <div className="p-2 max-sm:px-5 sm:border-r sm:border-rule">
            <Input className="sm" type="search" aria-label="Search settings" placeholder="Search" value={query} onChange={({ target }) => setQuery(target.value)} />
          </div>
          <TabsList ref={setTabs} aria-label="Settings" className="scrollbar-hidden h-auto overflow-x-auto border-rule max-sm:border-b max-sm:px-3 sm:flex-col sm:border-r sm:px-2 sm:pb-2">
            {Object.entries(settingsPages).map(([id, name]) => (
              <TabsTrigger key={id} value={id} {...found && id === page && { tabIndex: 0 }} className="h-control sm:rounded sm:text-start sm:data-[state=active]:bg-ink sm:data-[state=active]:text-sheet sm:after:hidden">{name}</TabsTrigger>
            ))}
          </TabsList>
          {found && (
            <ScrollArea className="min-h-0 px-5 py-3 sm:col-start-2 sm:row-span-2 sm:row-start-1">
              <p role="status" className="pb-2 text-ink-2">{found.length ? found.length === 1 ? '1 setting' : `${found.length} settings` : 'No setting has these words.'}</p>
              {found.map(({ id, label, hint, page }) => (
                <button key={id} type="button" onClick={() => show(page, id)}
                  className="flex w-full items-baseline justify-between gap-6 border-t border-rule py-2 text-left hover:bg-line focus-visible:-outline-offset-2">
                  <span className="min-w-0">{label}{hint && <span className="block text-xs text-ink-2">{hint}</span>}</span>
                  <span className="shrink-0 text-xs text-ink-2">{settingsPages[page]}</span>
                </button>
              ))}
              {project && <p className="border-t border-rule py-2 text-ink-2">Rizin has settings of its own. <Button variant="link" className="h-auto" onClick={() => show('engine')}>Open Engine</Button> to search them.</p>}
            </ScrollArea>
          )}
          <ScrollArea tabIndex={-1} className={cn('min-h-0 sm:col-start-2 sm:row-span-2 sm:row-start-1', found && 'hidden')}>
            {pane('general', <>
              <Scope files=", for every file" />
              <ThemePicker />
              <Choice {...setting('density')} value={settings.density} usual={usual.density} options={densities.map(value => [value, densityNames[value]])} onChange={settings.setDensity} />
              <Choice {...setting('code-size')} value={settings.codeSize} usual={usual.codeSize} options={codeSizes.map(size => [size, size + ' px'])} onChange={settings.setCodeSize} />
              <CodeFont />
              <Choice {...setting('first-view')} value={settings.firstView} usual={usual.firstView}
                options={[['file', 'By the file'], ...VIEWS.map(({ id, title }): [FirstView, string] => [id, title])]} onChange={settings.setFirstView} />
              <Switch {...setting('line-numbers')}
                checked={settings.showLineNumbers} usual={usual.showLineNumbers} onChange={settings.setShowLineNumbers} />
              <Switch {...setting('listing-bytes')}
                checked={settings.showBytes} usual={usual.showBytes} onChange={settings.setShowBytes} />
              <Switch {...setting('letter-keys')}
                checked={settings.letterKeys} usual={usual.letterKeys} onChange={settings.setLetterKeys} />
              <Switch {...setting('source-lines')}
                checked={settings.showSourceLines} usual={usual.showSourceLines} onChange={settings.setShowSourceLines} />
              <SettingRow label="Layout" hint="Shows the function list and one pane in the open tab, in their first sizes.">
                <Button size="sm" variant="outline" onClick={() => {
                  resetLayout();
                  toast.success('Layout reset');
                }}>Reset layout</Button>
              </SettingRow>
              <SettingRow label="Preferences" hint={setting('reset-preferences').hint}>
                <Button id="reset-preferences" size="sm" variant="outline" onClick={async () => {
                  if (!await confirmed('Reset the theme and every setting under General, Terminal, Analysis and Storage to its default?', {
                    accept: 'Reset preferences', danger: true, text: 'Projects, scripts, allowed extensions and command history are kept.',
                  })) return;
                  settings.resetSettings();
                  toast.success('Preferences reset');
                }}>{setting('reset-preferences').label}</Button>
              </SettingRow>
              <ExtensionSettings />
            </>)}
            {pane('terminal', <>
              <Scope files=", for every file" />
              <Choice {...setting('terminal-font-size')} value={settings.terminalFontSize} usual={usual.terminalFontSize}
                options={[10, 11, 12, 13, 14, 16, 18].map(size => [size, size + ' px'])} onChange={settings.setTerminalFontSize} />
              <Choice {...setting('terminal-scrollback')} value={settings.terminalScrollback} usual={usual.terminalScrollback}
                options={[1000, 5000, 10000, 50000].map(lines => [lines, lines.toLocaleString()])} onChange={settings.setTerminalScrollback} />
              <Choice {...setting('terminal-min-chars')} value={settings.terminalAutocompleteMinChars} usual={usual.terminalAutocompleteMinChars}
                options={[1, 2, 3, 4, 5, 6, 8, 10].map(count => [count, count === 1 ? '1 character' : count + ' characters'])} onChange={settings.setTerminalAutocompleteMinChars} />
              <Choice {...setting('terminal-max-results')} value={settings.terminalAutocompleteMaxResults} usual={usual.terminalAutocompleteMaxResults}
                options={[5, 8, 12, 16, 20, 30, 50, 100].map(count => [count, String(count)])} onChange={settings.setTerminalAutocompleteMaxResults} />
              <Choice {...setting('terminal-history')} value={settings.terminalHistory} usual={usual.terminalHistory}
                options={[['project', 'Per project'], ['shared', 'One list']]} onChange={settings.setTerminalHistory} />
              <Switch {...setting('terminal-screen-reader')}
                checked={settings.terminalScreenReader} usual={usual.terminalScreenReader} onChange={settings.setTerminalScreenReader} />
            </>)}
            {pane('analysis', <>
              <Scope>They count when a file is opened. The Engine tab has the settings of the open project.</Scope>
              <fieldset className="py-2">
                <legend>{setting('analysis-level').label}</legend>
                <div className="flex items-start justify-between gap-6 pb-1.5">
                  <p className="text-xs text-ink-2">{setting('analysis-level').hint}</p>
                  {settings.analysisDepth !== usual.analysisDepth && (
                    <ResetSetting {...setting('analysis-level')} to={depths[stages[usual.analysisDepth - 1]].name} run={() => settings.setAnalysisDepth(usual.analysisDepth)} />
                  )}
                </div>
                {stages.map((id, at) => (
                  <label key={id} className="flex gap-2 py-1">
                    <input type="radio" id={settings.analysisDepth === at + 1 ? 'analysis-level' : undefined} name="analysis-level" className="mt-0.5 h-4 w-4 shrink-0" checked={settings.analysisDepth === at + 1} onChange={() => settings.setAnalysisDepth(at + 1)} />
                    <span>
                      {depths[id].name} (<span className="font-mono text-xs">{id}</span>)
                      <span className="block text-xs text-ink-2">{depths[id].cost} {at ? 'Adds' : 'Finds'} {depths[id].adds}.</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <Switch {...setting('skip-analysis')}
                checked={settings.noAnalysis} usual={usual.noAnalysis} onChange={settings.setNoAnalysis} />
              <Choice {...setting('max-output')} value={settings.maxOutputSizeMb} usual={usual.maxOutputSizeMb}
                options={[4, 8, 16, 32, 64].map(size => [size, size + ' MiB'])} onChange={settings.setMaxOutputSizeMb} />
            </>)}
            {pane('io', <>
              <Scope>These count when a file is opened.</Scope>
              <Choice {...setting('start-script')} value={starters.some(({ id }) => id === settings.startScript) ? settings.startScript : ''} usual={usual.startScript}
                options={[['', 'None'], ...starters.map(({ id, name }): [string, string] => [id, name])]} onChange={settings.setStartScript} />
              <Switch {...setting('open-writable')}
                checked={settings.openWritable} usual={usual.openWritable} onChange={settings.setOpenWritable} />
              <Switch {...setting('io-cache')}
                checked={settings.ioCache} usual={usual.ioCache} onChange={settings.setIoCache} />
              {versions.length > 0 && (
                <SettingRow label="Offline installation" hint={versions.join(', ')}>
                  <div className="flex flex-wrap justify-end gap-2">
                    {import.meta.env.VITE_RIZIN_MANIFEST_SHA256 && (
                      <Button size="sm" variant="outline" className="h-auto min-h-control whitespace-normal" asChild><a href={import.meta.env.BASE_URL + 'offline-recovery.html'} target="_blank" rel="noopener">Offline recovery</a></Button>
                    )}
                    <Button size="sm" variant="outline" className="h-auto min-h-control whitespace-normal" onClick={() => void removeOffline()}>Remove offline files</Button>
                  </div>
                </SettingRow>
              )}
              <InstallationSettings versions={versions} onChange={setVersions} />
              <StorageLimits />
              <LegacyCache />
            </>)}
            {settingsPages.online && pane('online', <OnlineSettings />)}
            {pane('assistant', <Suspense fallback={<p className="text-ink-2">Loading…</p>}><AssistantSettings /></Suspense>)}
            {pane('runtime', <RuntimeReport />)}
            {pane('engine', project ? <EngineSettings {...project} />
              : <p className="text-ink-2">Open a file to see the settings that Rizin uses for it.</p>)}
          </ScrollArea>
        </Tabs>
      </DialogPanel>
    </Dialog>
  );
}

// it starts anew each time, at the page that was asked for.
export const SettingsDialog = (props: SettingsProps) => useUIStore(state => state.settingsDialogOpen) ? <OpenSettings {...props} /> : null;

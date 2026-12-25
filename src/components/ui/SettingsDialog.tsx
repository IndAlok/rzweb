import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, Input, ScrollArea, Select, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { useMedia } from '@/hooks/useMedia';
import { codeSizes, densities, type Density } from '@/lib/appearance';
import { clearCache, getCachedVersions, type RizinInstance } from '@/lib/rizin';
import { fontProblem } from '@/lib/fonts';
import { setting, settingsPages } from '@/lib/settingNames';
import { systemTheme, THEMES, type ThemeId } from '@/lib/themes';
import { confirmed } from '@/lib/ask';
import { composes } from '@/lib/shortcuts';
import { VIEWS, type FirstView } from '@/lib/views';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { resetLayout, useSettingsStore, useUIStore } from '@/stores';
import { keepsSettings } from '@/stores/siteStorage';
import { OnlineSettings } from '@/components/online/OnlineSettings';
import { depths } from '../../../mcp/src/passes';
import { stages } from '../../../mcp/src/stages';
import { EngineSettings } from './EngineSettings';
import { ExtensionSettings } from './ExtensionSettings';
import { InstallationSettings } from './InstallationSettings';
import { LegacyCache } from './LegacyCache';
import { RuntimeReport } from './RuntimeReport';
import { SettingRow } from './SettingRow';
import { StorageLimits } from './StorageLimits';

const Scope = ({ files = '', children = '' }: { files?: string; children?: string }) => (
  <p className="pb-2 text-ink-2">
    {keepsSettings() ? `Kept in this browser${files}. ` : 'This browser saves nothing for this site. Changes apply until you close this page. '}{children}
  </p>
);

function Choice<T extends string | number>({ id, label, hint, value, options, onChange }: {
  id: string;
  label: string;
  hint?: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <SettingRow id={id} label={label} hint={hint}>
      <Select id={id} className="sm w-36" aria-describedby={hint && id + '-hint'} value={value}
        onChange={({ target }) => onChange(options[target.selectedIndex][0])}>
        {options.map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </Select>
    </SettingRow>
  );
}

function Switch({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <SettingRow id={id} label={label} hint={hint}>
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
      <legend className="pb-1.5">{setting('theme').label}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {tiles.map(({ id, name, sample }) => (
          <label key={id} className={cn('relative block cursor-default overflow-hidden rounded border border-edge hover:border-ink',
            'focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink', theme === id && 'border-ink')}>
            <input type="radio" id={theme === id ? 'theme' : undefined} name="theme" value={id} checked={theme === id} onChange={() => setTheme(id)} className="sr-only" />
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
  const [name, setName] = useState(codeFont);
  const problem = fontProblem(codeFont);
  const save = () => setCodeFont(name.trim());
  return (
    <SettingRow {...setting('code-font')} hint="The name of a font that is installed on this device. Empty means JetBrains Mono.">
      <div className="w-36 shrink-0">
        <Input id="code-font" className="sm" autoComplete="off" spellCheck={false} placeholder="JetBrains Mono" aria-describedby="code-font-hint code-font-problem"
          value={name} onChange={({ target }) => setName(target.value)} onBlur={save} onKeyDown={event => { if (event.key === 'Enter' && !composes(event.nativeEvent)) save(); }} />
        <p id="code-font-problem" role="status" className="pt-1 text-xs text-danger">{problem}</p>
      </div>
    </SettingRow>
  );
}

const densityNames: Record<Density, string> = { compact: 'Compact', normal: 'Normal', large: 'Large' };

export function SettingsDialog({ project }: { project: { rizin: RizinInstance; name: string } | null }) {
  const settingsDialogOpen = useUIStore(state => state.settingsDialogOpen);
  const settingsPage = useUIStore(state => state.settingsPage);
  const settingsRow = useUIStore(state => state.settingsRow);
  const { setSettingsDialogOpen } = useUIStore.getState();
  const settings = useSettingsStore();
  const [versions, setVersions] = useState<string[]>([]);
  const wide = useMedia('(min-width: 700px)');

  useEffect(() => {
    if (settingsDialogOpen) void getCachedVersions().then(setVersions);
  }, [settingsDialogOpen]);

  const removeOffline = async () => {
    if (!await confirmed('Remove the offline app and runtime from this site?', {
      accept: 'Remove', danger: true, text: 'Save your work first. You will need the server to reopen the app. Saved projects will remain.',
    })) return;
    try {
      await clearCache();
      setVersions(await getCachedVersions());
      toast.success('Removed the offline installation.');
    } catch (error) { toast.error(String(error)); }
  };

  // the control that the search led to is only there when the dialog is.
  const wanted = useMemo(() => ({ get current() { return settingsRow ? document.getElementById(settingsRow) : null; } }), [settingsRow]);
  const page = (id: string, children: ReactNode) => <TabsContent value={id} className="p-5 pt-4">{children}</TabsContent>;

  return (
    <Dialog open={settingsDialogOpen} onOpenChange={setSettingsDialogOpen}>
      <DialogContent aria-describedby={undefined} focusFirst={wanted} className="max-w-3xl grid-rows-[auto_1fr] gap-0 p-0 [--head:22px] max-sm:h-dvh sm:h-[min(92vh,680px)]">
        <DialogHeader className="border-b border-rule px-5 py-3">
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue={settingsPage} orientation={wide ? 'vertical' : 'horizontal'}
          className="grid min-h-0 max-sm:grid-rows-[auto_1fr] sm:grid-cols-[168px_1fr]">
          <TabsList aria-label="Settings" className="scrollbar-hidden h-auto overflow-x-auto border-rule max-sm:border-b max-sm:px-3 sm:flex-col sm:border-r sm:p-2">
            {Object.entries(settingsPages).map(([id, name]) => (
              <TabsTrigger key={id} value={id} className="h-control sm:rounded sm:data-[state=active]:bg-ink sm:data-[state=active]:text-sheet sm:after:hidden">{name}</TabsTrigger>
            ))}
          </TabsList>
          <ScrollArea className="min-h-0">
            {page('general', <>
              <Scope files=", for every file" />
              <ThemePicker />
              <Choice {...setting('density')} value={settings.density} options={densities.map(value => [value, densityNames[value]])} onChange={settings.setDensity} />
              <Choice {...setting('code-size')} value={settings.codeSize} options={codeSizes.map(size => [size, size + ' px'])} onChange={settings.setCodeSize} />
              <CodeFont />
              <Choice {...setting('first-view')} hint="Code opens as a listing, unknown files as bytes." value={settings.firstView}
                options={[['file', 'By the file'], ...VIEWS.map(({ id, title }): [FirstView, string] => [id, title])]} onChange={settings.setFirstView} />
              <Switch {...setting('line-numbers')} hint="Shows the addresses in front of instructions and decompiled lines."
                checked={settings.showLineNumbers} onChange={settings.setShowLineNumbers} />
              <Switch {...setting('listing-bytes')} hint="Shows the bytes of an instruction where the pane has room for them."
                checked={settings.showBytes} onChange={settings.setShowBytes} />
              <Switch {...setting('source-lines')} hint="Names the file and line above the instruction where it starts, when the debug information has them."
                checked={settings.showSourceLines} onChange={settings.setShowSourceLines} />
              <Switch {...setting('letter-keys')} hint="G, X, N and the others in views of code. Switch them off if you dictate text."
                checked={settings.letterKeys} onChange={settings.setLetterKeys} />
              <SettingRow label="Layout" hint="Shows the function list and one pane in the open tab, in their first sizes.">
                <Button size="sm" variant="outline" onClick={() => {
                  resetLayout();
                  toast.success('Layout reset');
                }}>Reset layout</Button>
              </SettingRow>
              <SettingRow label="Preferences" hint="Projects, scripts, allowed extensions and command history are kept.">
                <Button id="reset-preferences" size="sm" variant="outline" onClick={async () => {
                  if (!await confirmed('Reset the theme and every setting under General, Terminal, Analysis and I/O & Storage to its default?', {
                    accept: 'Reset preferences', danger: true, text: 'Projects, scripts, allowed extensions and command history are kept.',
                  })) return;
                  settings.resetSettings();
                  toast.success('Preferences reset');
                }}>{setting('reset-preferences').label}</Button>
              </SettingRow>
              <ExtensionSettings />
            </>)}
            {page('terminal', <>
              <Scope files=", for every file" />
              <Choice {...setting('terminal-font-size')} value={settings.terminalFontSize}
                options={[10, 11, 12, 13, 14, 16, 18].map(size => [size, size + ' px'])} onChange={settings.setTerminalFontSize} />
              <Choice {...setting('terminal-scrollback')} value={settings.terminalScrollback}
                options={[1000, 5000, 10000, 50000].map(lines => [lines, lines.toLocaleString()])} onChange={settings.setTerminalScrollback} />
              <Choice {...setting('terminal-min-chars')} hint="Tab asks for suggestions at any time." value={settings.terminalAutocompleteMinChars}
                options={[1, 2, 3, 4, 5, 6, 8, 10].map(count => [count, count === 1 ? '1 character' : count + ' characters'])} onChange={settings.setTerminalAutocompleteMinChars} />
              <Choice {...setting('terminal-max-results')} value={settings.terminalAutocompleteMaxResults}
                options={[5, 8, 12, 16, 20, 30, 50, 100].map(count => [count, String(count)])} onChange={settings.setTerminalAutocompleteMaxResults} />
              <Choice {...setting('terminal-history')} hint="Private tabs keep theirs in memory only." value={settings.terminalHistory}
                options={[['project', 'Per project'], ['shared', 'One list']]} onChange={settings.setTerminalHistory} />
              <Switch {...setting('terminal-screen-reader')} hint="Exposes the terminal text to screen readers. Long output takes more time to print."
                checked={settings.terminalScreenReader} onChange={settings.setTerminalScreenReader} />
            </>)}
            {page('analysis', <>
              <Scope>They count when a file is opened. The Engine tab has the settings of the open project.</Scope>
              <fieldset className="py-2">
                <legend>{setting('analysis-level').label}</legend>
                <p className="pb-1.5 text-xs text-ink-2">Runs when a file is opened for the first time. An open project goes deeper with Run analysis.</p>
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
              <Switch {...setting('skip-analysis')} hint="For a quick look. Run analysis is in the Analysis menu."
                checked={settings.noAnalysis} onChange={settings.setNoAnalysis} />
              <Choice {...setting('max-output')} hint="A larger limit shows more of a long listing and takes more memory." value={settings.maxOutputSizeMb}
                options={[4, 8, 16, 32, 64].map(size => [size, size + ' MB'])} onChange={settings.setMaxOutputSizeMb} />
            </>)}
            {page('io', <>
              <Scope>The cache counts when a file is opened.</Scope>
              <Switch {...setting('io-cache')} hint="Rizin keeps its writes in memory until they are committed."
                checked={settings.ioCache} onChange={settings.setIoCache} />
              {versions.length > 0 && (
                <SettingRow label="Offline installation" hint={versions.join(', ')}>
                  <div className="flex shrink-0 flex-wrap justify-end gap-2">
                    {import.meta.env.VITE_RIZIN_MANIFEST_SHA256 && (
                      <Button size="sm" variant="outline" asChild><a href="/offline-recovery.html" target="_blank" rel="noopener">Offline recovery</a></Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => void removeOffline()}>Remove offline files</Button>
                  </div>
                </SettingRow>
              )}
              <InstallationSettings versions={versions} onChange={setVersions} />
              <StorageLimits />
              <LegacyCache />
            </>)}
            {settingsPages.online && page('online', <OnlineSettings />)}
            {page('runtime', <RuntimeReport />)}
            {page('engine', project ? <EngineSettings {...project} />
              : <p className="text-ink-2">Open a file to see the settings that Rizin uses for it.</p>)}
          </ScrollArea>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

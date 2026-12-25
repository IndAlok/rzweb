import { appearanceEntries } from '@/components/shell/menus';
import type { BarMenu, MenuItem } from '@/components/ui/Menu';
import type { Appearance } from '@/lib/appearance';
import { KEYS, keyText } from '@/lib/shortcuts';

type Act = () => void;

export interface Home {
  // why no project file can be opened now.
  closed?: string;
  // the browser keeps nothing for this site.
  refused: boolean;
  projects: number;
  exporting: boolean;
  appearance: Pick<Appearance, 'theme' | 'density'>;
  act: {
    open: Act; openProject: Act; exportAll: Act;
    appearance: (change: Partial<Pick<Appearance, 'theme' | 'density'>>) => void;
    storage: Act; settings: (section?: string) => void; shortcuts: Act; formats: Act; problem: Act; visit: (address: string) => void;
  };
}

export const SOURCE = 'https://github.com/IndAlok/rzweb';
export const RIZIN = 'https://rizin.re';

export function homeMenus({ closed, refused, projects, exporting, appearance, act }: Home): BarMenu[] {
  const link = (label: string, address: string): MenuItem => ({ label, hint: address.replace('https://', ''), run: () => act.visit(address) });
  return [
    { label: 'File', entries: () => [
      { label: 'Open a file', run: act.open, keys: keyText(KEYS.open) },
      { label: 'Open project file', run: act.openProject, blocked: closed },
      null,
      { label: 'Export all projects', run: act.exportAll, blocked: exporting ? 'The projects are being packed.' : projects ? undefined : 'There is no project yet.' },
    ] },
    { label: 'View', entries: () => appearanceEntries(appearance, act.appearance) },
    { label: 'Tools', entries: () => [
      { label: 'Project storage', run: act.storage, blocked: refused ? 'This browser saves nothing for this site.' : undefined },
      { label: 'Settings', run: () => act.settings(), keys: keyText(KEYS.settings) },
    ] },
    { label: 'Help', entries: () => [
      { label: 'Keyboard shortcuts', run: act.shortcuts, keys: keyText(KEYS.shortcuts) },
      { label: 'Formats and processors', run: act.formats },
      null,
      { label: 'Engine report', run: () => act.settings('runtime') },
      { label: 'Report a problem', run: act.problem },
      { label: 'Licenses', run: () => act.visit('licenses.txt') },
      null,
      link('RzWeb on GitHub', SOURCE),
      link('IndAlok', 'https://github.com/IndAlok'),
      link('Rizin', RIZIN),
      link('Secured with Snyk', 'https://snyk.io'),
    ] },
  ];
}

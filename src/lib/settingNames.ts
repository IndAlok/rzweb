import { onlineServer } from '@/lib/server/client';

export const settingsPages = {
  general: 'General', terminal: 'Terminal', analysis: 'Analysis', io: 'Storage', ...onlineServer() && { online: 'Online server' }, assistant: 'Assistant', runtime: 'Runtime', engine: 'Engine',
};

// the settings by the id of their control: the page they are on, the name there and what it says about them.
const names = {
  theme: ['general', 'Theme'],
  density: ['general', 'Rows and controls'],
  'code-size': ['general', 'Code size'],
  'code-font': ['general', 'Code font', 'The name of a font that is installed on this device. Empty means JetBrains Mono.'],
  'first-view': ['general', 'First view of a file', 'Code opens as a listing, unknown files as bytes.'],
  'line-numbers': ['general', 'Addresses in the listing', 'Shows the addresses in front of instructions and decompiled lines.'],
  'letter-keys': ['general', 'Single-letter shortcuts', 'G, X, N and the others in views of code. Switch them off if you dictate text.'],
  'listing-bytes': ['general', 'Bytes in the listing', 'Shows the bytes of an instruction where the pane has room for them.'],
  'source-lines': ['general', 'Source lines in the listing', 'Names the file and line above the instruction where it starts, when the debug information has them.'],
  'reset-preferences': ['general', 'Reset preferences', 'Projects, scripts, allowed extensions and command history are kept.'],
  'terminal-font-size': ['terminal', 'Text size'],
  'terminal-scrollback': ['terminal', 'Lines kept for scrolling back'],
  'terminal-min-chars': ['terminal', 'Suggest commands after', 'Tab asks for suggestions at any time.'],
  'terminal-max-results': ['terminal', 'Suggestions at once'],
  'terminal-history': ['terminal', 'Command history', 'Private tabs keep theirs in memory only.'],
  'terminal-screen-reader': ['terminal', 'Screen reader mode', 'Exposes the terminal text to screen readers. Long output takes more time to print.'],
  'analysis-level': ['analysis', 'Analysis level', 'Runs when a file is opened for the first time. An open project goes deeper with Run analysis.'],
  'skip-analysis': ['analysis', 'Open without analysis', 'For a quick look. Run analysis is in the Analysis menu.'],
  'max-output': ['analysis', 'Longest answer of a command', 'A larger limit shows more of a long listing and takes more memory.'],
  'start-script': ['io', 'Start script', 'Runs before each new file is loaded, as .rizinrc does in rizin. -N in the options leaves it out. The project keeps its text.'],
  'open-writable': ['io', 'Open files for writing', 'As with rizin -w. Write commands, the hex editor and scripts work at once. The file on your disk is never changed.'],
  'io-cache': ['io', 'Write cache', 'Rizin keeps its writes in memory until they are committed.'],
  'assistant-provider': ['assistant', 'Provider of the assistant', 'Answers questions about the open program with a key of your own, or with a model on your computer.'],
<<<<<<< HEAD
  'kept-autosaves': ['io', 'Autosaves per project', 'Older ones are removed. Snapshots, pinned revisions, the initial project and the analysis before the first change stay.'],
  'own-plugins': ['runtime', 'Plugins of your own', 'Adds commands, processors or file formats that you compiled with the kit, which has an example. A plugin can read and change each file you open. Files that are open already keep the plugins they started with.'],
=======
  'kept-autosaves': ['io', 'Autosaves per project', 'Older ones are removed. Snapshots, pinned versions, the initial project and the analysis before the first change stay.'],
>>>>>>> 8bd16b9 (repair-people: the page speaks of saved versions, the check of the exports waits for each button)
  'storage-limit': ['io', 'Storage limit (MiB)', 'Above it, the oldest autosaves of all projects that are not pinned go first. Empty means no limit.'],
} satisfies Record<string, [page: keyof typeof settingsPages, label: string, hint?: string]>;

type SettingId = keyof typeof names;

export const setting = (id: SettingId) => {
  const [, label, hint]: [string, string, string?] = names[id];
  return { id, label, hint };
};

export const allSettings = (Object.keys(names) as SettingId[]).map(id => ({ ...setting(id), page: names[id][0] }));

export const settingsNamed = (query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return allSettings.filter(({ label, page, hint = '' }) => {
    const text = `${settingsPages[page]} ${label} ${hint}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
};

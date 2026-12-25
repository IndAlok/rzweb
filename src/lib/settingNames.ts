import { onlineServer } from '@/lib/server/client';

export const settingsPages = {
  general: 'General', terminal: 'Terminal', analysis: 'Analysis', io: 'I/O & Storage', ...onlineServer() && { online: 'Online server' }, runtime: 'Runtime', engine: 'Engine',
};

// the settings by the id of their control: the page they are on and the name there.
const names = {
  theme: ['general', 'Theme'],
  density: ['general', 'Rows and controls'],
  'code-size': ['general', 'Code size'],
  'code-font': ['general', 'Code font'],
  'first-view': ['general', 'First view of a file'],
  'line-numbers': ['general', 'Addresses in the listing'],
  'letter-keys': ['general', 'Shortcuts of a single letter'],
  'listing-bytes': ['general', 'Bytes in the listing'],
  'source-lines': ['general', 'Source lines in the listing'],
  'reset-preferences': ['general', 'Reset preferences'],
  'terminal-font-size': ['terminal', 'Text size'],
  'terminal-scrollback': ['terminal', 'Lines kept for scrolling back'],
  'terminal-min-chars': ['terminal', 'Suggest commands after'],
  'terminal-max-results': ['terminal', 'Suggestions at once'],
  'terminal-history': ['terminal', 'Command history'],
  'terminal-screen-reader': ['terminal', 'Screen reader mode'],
  'analysis-level': ['analysis', 'Analysis level'],
  'skip-analysis': ['analysis', 'Open without analysis'],
  'max-output': ['analysis', 'Longest answer of a command'],
  'io-cache': ['io', 'Write cache'],
  'kept-autosaves': ['io', 'Autosaves per project'],
  'storage-limit': ['io', 'Storage limit (MB)'],
} as const;

type SettingId = keyof typeof names;

export const setting = (id: SettingId) => ({ id, label: names[id][1] });

export const allSettings = (Object.keys(names) as SettingId[]).map(id => ({ ...setting(id), page: names[id][0] }));

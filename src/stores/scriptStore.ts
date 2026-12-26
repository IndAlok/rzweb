import { create, createStore, type StateCreator } from 'zustand';
import { persist } from 'zustand/middleware';
import { isText, rowsOf, siteStorage, soundMerge, text } from './siteStorage';

export interface SavedScript {
  id: string;
  name: string;
  content: string;
  updatedAt: number;
}

interface ScriptState {
  scripts: SavedScript[];
  upsertScript: (name: string, content: string, opened?: SavedScript | null) => SavedScript;
  // returns the undo.
  deleteScript: (script: SavedScript) => () => void;
}

const STARTER_SCRIPTS: SavedScript[] = [
  {
    id: 'starter-overview',
    name: 'overview.rz',
    content: '# Format, sections, and function count\ni\niS\nafl~?',
    updatedAt: 0,
  },
  {
    id: 'starter-strings',
    name: 'strings.rz',
    content: '# Quiet list of strings\nizzq',
    updatedAt: 0,
  },
  {
    id: 'starter-functions-js',
    name: 'list-functions.js',
    content:
      '// JavaScript with the synchronous rz API.\n' +
      'const fns = rz.cmdj("aflj") || [];\n' +
      'rz.log(`Functions: ${fns.length}`);\n' +
      'for (const f of fns.slice(0, 25)) {\n' +
      '  rz.log(`0x${f.offset.toString(16).padStart(8, "0")}  ${f.name}`);\n' +
      '}',
    updatedAt: 0,
  },
  {
    id: 'starter-largest-functions',
    name: 'largest-functions.js',
    content: `// @extension Largest functions
// @version 1.0
// @api 1
// @kind panel
// @access records

const { items } = await rz.listFunctions(0, Infinity);
items.sort((a, b) => b.size - a.size);
return {
  columns: ['name', { title: 'address', kind: 'address' }, { title: 'size', kind: 'number' }, { title: 'blocks', kind: 'number' }],
  rows: items.slice(0, 100).map(item => [item.name, item.address, item.size, item.nbb]),
};`,
    updatedAt: 0,
  },
  {
    id: 'starter-symbols',
    name: 'symbols.js',
    content: `// @extension Symbols
// @version 1.0
// @api 1
// @kind exporter
// @access records

const { items } = await rz.records('isj', 0, Infinity);
const lines = items.map(({ address, record }) => (address ?? 'none') + ' ' + record.name);
return { name: 'symbols.txt', content: lines.join('\\n') };`,
    updatedAt: 0,
  },
];

function freeName(name: string, others: SavedScript[]) {
  const taken = new Set(others.map((s) => s.name));
  // the extension picks the language, so the number goes before it.
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let free = name;
  for (let i = 2; taken.has(free); i++) free = `${stem} ${i}${extension}`;
  return free;
}

const initialize: StateCreator<ScriptState> = (set, get) => ({
  scripts: STARTER_SCRIPTS,

  upsertScript: (name, content, opened) => {
    const { scripts } = get();
    const current = scripts.find((s) => s.id === opened?.id);
    // saved elsewhere since it was opened: keep both texts.
    const replaces = !current || current.content === opened?.content;
    const script: SavedScript = {
      id: opened && replaces ? opened.id : crypto.randomUUID(),
      name: freeName(name.trim() || 'Untitled', replaces ? scripts.filter((s) => s !== current) : scripts),
      content,
      updatedAt: Date.now(),
    };
    set({
      scripts: current && replaces ? scripts.map((s) => (s === current ? script : s)) : [script, ...scripts],
    });
    return script;
  },

  deleteScript: (script) => {
    const { scripts } = get();
    const index = scripts.findIndex((s) => s.id === script.id);
    const deleted = scripts[index] ?? script;
    set({ scripts: scripts.filter((s) => s !== deleted) });
    return () => {
      const { scripts: left } = get();
      // new scripts go on top, so count from the end.
      const at = Math.max(left.length - (scripts.length - 1 - index), 0);
      // the editor may have saved it again since.
      const id = left.some((s) => s.id === deleted.id) ? crypto.randomUUID() : deleted.id;
      const restored = { ...deleted, id, name: freeName(deleted.name, left) };
      set({ scripts: [...left.slice(0, at), restored, ...left.slice(at)] });
    };
  },
});

export const createTemporaryScript = () => createStore(initialize);

const STORAGE_KEY = 'rzweb-scripts';

export const useScriptStore = create<ScriptState>()(
  persist(
    (set, get, api) => {
      const { upsertScript, deleteScript, ...state } = initialize(set, get, api);
      // another window may have saved since this one read the list. start from what is stored.
      const shared = <A extends unknown[], R>(change: (...args: A) => R) => (...args: A): R => {
        void useScriptStore.persist?.rehydrate();
        const { scripts } = get();
        try {
          return change(...args);
        } catch (error) {
          // persist sets the state before it writes.
          try { set({ scripts }); } catch { /* the stored list is still the old one. */ }
          throw error;
        }
      };
      return {
        ...state,
        upsertScript: shared(upsertScript),
        deleteScript: shared((script: SavedScript) => shared(deleteScript(script))),
      };
    },
    {
      name: STORAGE_KEY,
      storage: siteStorage(error => { throw error; }),
      // the text of a script is kept even when the rest of its row is damaged.
      merge: soundMerge<ScriptState>({
        scripts: rowsOf(({ id, name, content, updatedAt }, index) => isText(content)
          ? { id: text(id) ?? 'damaged-' + index, name: text(name) ?? 'Untitled', content, updatedAt: Number.isFinite(updatedAt) ? Number(updatedAt) : 0 } : undefined),
      }),
      partialize: (state) => ({ scripts: state.scripts }),
    }
  )
);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === STORAGE_KEY) void useScriptStore.persist.rehydrate();
  });
}

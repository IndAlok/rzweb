// plugins that a person compiled with the kit of the engine. the engine loads those in this folder with each session.
const folder = '/home/web_user/.local/lib/rizin/plugins';
const stopped = 'It stopped the engine while it was loaded.';

export interface PluginFile {
  name: string;
  data: Uint8Array;
}

// what the engine said of each file: nothing when it took it.
export type PluginAnswers = Record<string, string>;

interface Files {
  mkdir(path: string): void;
  writeFile(path: string, data: Uint8Array): void;
}

export function requirePluginName(name: string) {
  if (!name.endsWith('.so')) throw new Error(`${name} is no plugin. The compiler writes one when its output is named with .so at the end.`);
}

export function putPlugins(files: Files, plugins: readonly PluginFile[]) {
  if (!plugins.length) return;
  let path = '';
  for (const part of folder.slice(1).split('/')) {
    path += '/' + part;
    try {
      files.mkdir(path);
    } catch { /* it is there */ }
  }
  for (const { name, data } of plugins) files.writeFile(`${folder}/${name}`, data);
}

// why a plugin was not loaded. nothing when it was.
export function refusal(name: string, answers: PluginAnswers | undefined): string {
  const reason = answers ? answers[name] ?? 'The engine did not find it.' : 'This engine loads no plugins from files.';
  return reason.replace(/^ERROR: */, '').split(folder + '/').join('').trim();
}

// the plugin that ended the engine.
export const stoppedBy = (answers: PluginAnswers = {}) => Object.keys(answers).find(name => answers[name] === stopped);

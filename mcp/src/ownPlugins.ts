export const pluginFolder = '/home/web_user/.local/lib/rizin/plugins';
const stopped = 'It stopped the engine while it was loaded.';
export const stillStarting = 'It was still starting after 20 seconds.';

export interface PluginFile {
  name: string;
  data: Uint8Array;
}

// per file: empty when the engine loaded it.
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
  for (const part of pluginFolder.slice(1).split('/')) {
    path += '/' + part;
    try {
      files.mkdir(path);
    } catch { /* it is there */ }
  }
  for (const { name, data } of plugins) files.writeFile(`${pluginFolder}/${name}`, data);
}

export function refusal(name: string, answers: PluginAnswers | undefined): string {
  const reason = answers ? answers[name] ?? 'The engine did not find it.' : 'This engine loads no plugins from files.';
  return reason.replace(/^ERROR: */, '').split(pluginFolder + '/').join('').trim();
}

export const endlessPlugin = (name: string) => `The plugin ${name} was still starting after 20 seconds. Start the server without it.`;

// the engine records a plugin as stopping it before loading it, then updates the result.
export const watchPlugins = (loading: (name?: string) => void): PluginAnswers => new Proxy<PluginAnswers>({}, {
  set(answers, name: string, reason: string) {
    answers[name] = reason;
    loading(reason === stopped ? name : undefined);
    return true;
  },
});

export const stoppedBy = (answers: PluginAnswers = {}) => Object.keys(answers).find(name => answers[name] === stopped);

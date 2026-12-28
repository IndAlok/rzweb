import { distribution } from './engine.js';
import { versionText } from './runtimeManifest.js';
import { reasonOf } from './toolError.js';
import { version } from './version.js';

function engineLine(find: () => { dir?: string; pin?: string }) {
  try {
    const { dir, pin } = find();
    if (!dir) return 'No engine is installed. Run npm run engine.';
    const found = distribution(dir, pin);
    return found ? `Rizin ${versionText(found.manifest)}, build ${found.build.slice(0, 16)}` : `The engine in ${dir} has no manifest.json, so its version is not known.`;
  } catch (error) {
    return 'The engine cannot be used. ' + reasonOf(error);
  }
}

export const versionLines = (find: () => { dir?: string; pin?: string }) => `RzWeb ${version}\n${engineLine(find)}\n`;

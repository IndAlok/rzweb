import { requirePluginName } from '../../../mcp/src/ownPlugins';
import { RizinInstance } from './RizinInstance';
import { createRizinWorker } from './RizinLoader';
import { keepPlugin } from './pluginStore';

// only a plugin that an engine of its own has loaded is kept.
export async function addPlugin(file: File): Promise<void> {
  const { name } = file;
  requirePluginName(name);
  const data = new Uint8Array(await file.arrayBuffer());
  const engine = new RizinInstance(await createRizinWorker());
  const timer = setTimeout(() => engine.discard(new Error(`${name} was not added. It was still starting after 20 seconds.`)), 20_000);
  try {
    const { reason } = await engine.checkPlugin(name, data);
    if (reason) throw new Error(`${name} was not added. ${reason}`);
  } finally {
    clearTimeout(timer);
    engine.discard();
  }
  await keepPlugin({ name, data });
}

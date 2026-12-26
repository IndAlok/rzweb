import type { PluginFile } from '../../../mcp/src/ownPlugins';
import { atomicRemoval, atomicWrite, isStorageRefused, sharedDatabase } from './transaction';

export interface OwnPlugin extends PluginFile {
  on: boolean;
}

const getDB = sharedDatabase('rzweb-plugins', 1, db => { db.createObjectStore('plugins', { keyPath: 'name' }); });

export async function ownPlugins(): Promise<OwnPlugin[]> {
  return (await getDB()).getAll('plugins');
}

// for an engine that starts. a browser that keeps nothing has none.
export async function pluginsInUse(): Promise<OwnPlugin[]> {
  try {
    return (await ownPlugins()).filter(plugin => plugin.on);
  } catch (error) {
    if (isStorageRefused(error)) return [];
    throw error;
  }
}

export async function keepPlugin({ name, data }: PluginFile): Promise<void> {
  const db = await getDB();
  await atomicWrite(() => db.transaction('plugins', 'readwrite'), tx => tx.store.put({ name, data, on: true }));
}

export async function turnPlugin(name: string, on: boolean): Promise<void> {
  const db = await getDB();
  await atomicWrite(() => db.transaction('plugins', 'readwrite'), async tx => {
    const plugin: OwnPlugin | undefined = await tx.store.get(name);
    if (plugin) await tx.store.put({ ...plugin, on });
  });
}

export async function removePlugin(name: string): Promise<void> {
  const db = await getDB();
  await atomicRemoval(() => db.transaction('plugins', 'readwrite'), tx => tx.store.delete(name));
}

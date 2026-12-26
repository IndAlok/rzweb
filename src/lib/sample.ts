import url from '../../samples/harbour.elf?url';
import type { LoadedFile } from '@/stores/fileStore';
import { savedFile } from '@/stores/fileStore';
import { computeFileHash, createContext, listContextsForHash } from './rizin/contextStore';
import { takeOptions } from './rizin/startLine';
import { isStorageFull } from './rizin/transaction';

const NAME = 'harbour';

// the project of the sample program. the one that is there already goes on, and without room it stays in memory.
export async function openSample(temporary: boolean, analysisDepth: number): Promise<LoadedFile> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error('The site answered with ' + answer.status + '.');
  const data = new Uint8Array(await answer.arrayBuffer());
  if (!temporary) try {
    const [known] = await listContextsForHash(await computeFileHash(data));
    return savedFile(known ?? await createContext({ name: NAME, data, analysisDepth, ...takeOptions('') }));
  } catch (error) {
    if (!isStorageFull(error)) throw error;
  }
  return { id: crypto.randomUUID(), name: NAME, data, tab: {}, size: data.length, loadedAt: Date.now(), temporary: true, analysisDepth, ...takeOptions('') };
}

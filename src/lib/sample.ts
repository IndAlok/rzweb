import url from '../../samples/harbour.elf?url';
import type { LoadedFile } from '@/stores/fileStore';
import { savedFile } from '@/stores/fileStore';
import { computeFileHash, createContext, listContextsForHash } from './rizin/contextStore';

const NAME = 'harbour';

// the project of the sample program. the one that is there already goes on.
export async function openSample(temporary: boolean, analysisDepth: number): Promise<LoadedFile> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error('The site answered with ' + answer.status + '.');
  const data = new Uint8Array(await answer.arrayBuffer());
  if (temporary) return { id: crypto.randomUUID(), name: NAME, data, tab: {}, size: data.length, loadedAt: Date.now(), temporary, analysisDepth };
  const [known] = await listContextsForHash(await computeFileHash(data));
  return savedFile(known ?? await createContext({ name: NAME, data, analysisDepth }));
}

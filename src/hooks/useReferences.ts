import type { RizinInstance, XrefsResult } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { useEngineData } from './useEngineData';

const asked = new WeakMap<RizinInstance, { address: Address; revision: number; answer: Promise<XrefsResult> }>();

// what leads to an address and where its instruction leads. the parts of the page that show it ask the engine once.
// without the jumps inside a function, which the start of one would have as well.
export function useReferences(instance: RizinInstance | null, address: Address, revision: number, visible = true) {
  return useEngineData(instance, address, revision, rz => {
    const last = asked.get(rz);
    if (last?.address === address && last.revision === revision) return last.answer;
    const answer = rz.getXrefs(address, 'instruction');
    asked.set(rz, { address, revision, answer });
    answer.catch(() => asked.delete(rz));
    return answer;
  }, visible, 'references');
}

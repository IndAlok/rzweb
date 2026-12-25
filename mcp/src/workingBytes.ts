import type { EditSnapshot } from './editHistory.js';
import type { FileBytes } from './fileBytes.js';
import { decodeExtras } from './projectExtras.js';
import type { StoredRevision } from './store.js';

export interface WorkingBytes {
  image: FileBytes;
  edits?: EditSnapshot;
}

// a revision as a store gives it out: with its changes to unpack, or with the bytes themselves.
export type HeldRevision = Omit<StoredRevision, 'working'> & { working?: Uint8Array | WorkingBytes };

export async function readWorking({ working, meta }: HeldRevision, original: FileBytes): Promise<WorkingBytes> {
  if (!(working instanceof Uint8Array)) return working ?? { image: original };
  const { originalHash: workingHash, workingHash: originalHash } = meta.identity ?? {};
  const { original: image = original, edits } = await decodeExtras({
    extras: working, metadata: { runtime: '', achievedDepth: 0, originalHash, workingHash },
  }, original);
  return { image, edits };
}

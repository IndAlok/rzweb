import type { EditSnapshot } from './editHistory.js';
import type { FileBytes } from './fileBytes.js';
import { decodeExtras } from './projectExtras.js';
import type { StoredRevision } from './store.js';

export interface WorkingBytes {
  image: FileBytes;
  edits?: EditSnapshot;
}

export async function readWorking({ working, meta }: StoredRevision, original: FileBytes): Promise<WorkingBytes> {
  if (!working) return { image: original };
  const { originalHash: workingHash, workingHash: originalHash } = meta.identity ?? {};
  const { original: image = original, edits } = await decodeExtras({
    extras: working, metadata: { runtime: '', achievedDepth: 0, originalHash, workingHash },
  }, original);
  return { image, edits };
}

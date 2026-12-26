import { confirmed } from '@/lib/ask';
import { countText } from '@/lib/hex/text';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/library';
import { toast } from '@/lib/toast';

// an edit that holds more bytes than this, those before and those after it, cannot be undone.
export const forgets = (bytes: number) => bytes > 8388608;
export const LOST = 'This is too large to undo, and it clears the list of edits that can be undone.';

export async function removeBytes(rizin: RizinInstance, size: number, from: number, to: number) {
  const text = 'What follows moves up, headers and annotations stay in place.' + (forgets(2 * (size - from)) ? ' ' + LOST : '');
  if (!await confirmed(`Remove ${countText(to - from)}?`, { accept: 'Remove', danger: true, text })) return false;
  try {
    await rizin.spliceFile(from, to - from, 0, new Uint8Array(0));
    return true;
  } catch (error) {
    toast.error(reasonOf(error));
    return false;
  }
}

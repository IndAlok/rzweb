import '../compat';
import { commandMarks } from '../../../mcp/src/runtimeInventory';
import { reasonOf } from '../../../mcp/src/toolError';
import type { Asked, Told } from './commandMarks';
import { runtimeReport } from './runtimeAssets';

// unpacking takes 100 ms or more, too long for the page.
self.onmessage = ({ data: { base, pin, evidence } }: MessageEvent<Asked>) => {
  const tell = (answer: Told) => self.postMessage(answer);
  void runtimeReport(base, pin, evidence).then(({ inventory }) => tell({ marks: commandMarks(inventory!) }), error => tell({ error: reasonOf(error) }));
};

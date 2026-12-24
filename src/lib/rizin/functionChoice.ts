import { address64 } from '../../../mcp/src/location';
import type { AnalysisDifference, Entry } from '../../../mcp/src/semanticComparison';

// what a function can be compared with by hand. the ones with its name come first.
export function otherFunctions(rows: AnalysisDifference[], row: AnalysisDifference) {
  const side = row.current ? 'baseline' as const : 'current' as const;
  const candidates = new Set(row.shared?.candidates);
  const functions = rows.flatMap(other => other.table === 'functions' && other[side]?.address ? [other[side]!] : []);
  const [first, rest] = [true, false].map(wanted => functions.filter(entry => candidates.has(entry.address!) === wanted));
  return { side, functions: [...first, ...rest] };
}

export function chooseFunction(functions: Entry[], text: string) {
  const wanted = text.trim();
  const address = address64(wanted);
  const found = functions.filter(entry => address ? entry.address === address : entry.name === wanted);
  if (found.length > 1) throw new Error('Several functions are called ' + wanted + '. Enter an address.');
  if (!found.length) throw new Error(address ? 'No function starts at ' + address + ' there.' : 'No function is called ' + wanted + ' there.');
  return found[0].address!;
}

import { toNumber, requireAddress, addressValue, type Address, type FunctionLike } from '../rizin/analysisModel';
import type { DecompilerEngine, FunctionBriefing, FunctionSummary } from './types';

export function mapFunctionSummary(fn: FunctionLike, extra?: { nbb?: number }): FunctionSummary {
  const address = requireAddress(fn.offset);
  const addr = addressValue(address)!;
  const size = toNumber(fn.size) ?? 0;
  const rec = fn as { bbs?: unknown[]; nbbs?: number };
  let nbb = extra?.nbb ?? 0;
  if (!nbb && Array.isArray(rec.bbs)) nbb = rec.bbs.length;
  if (!nbb && typeof rec.nbbs === 'number') nbb = rec.nbbs;
  return {
    addr, address,
    name: fn.name || 'fcn.' + address.slice(2),
    size,
    nbb,
  };
}

export function assembleFunctionBriefing(args: {
  fn: FunctionLike;
  xrefs?: FunctionBriefing['xrefs'];
  strings?: Array<{ addr: Address; string: string }>;
  prototype?: string;
  vars?: unknown;
  decompile?: { code: string; engine: DecompilerEngine };
}): FunctionBriefing {
  return {
    summary: mapFunctionSummary(args.fn),
    prototype: args.prototype,
    vars: args.vars,
    xrefs: args.xrefs ?? { to: [], from: [] },
    strings: args.strings ?? [],
    decompile: args.decompile,
  };
}

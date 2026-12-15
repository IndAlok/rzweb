import { useMemo, useState } from 'react';
import type { RizinInstance } from '@/lib/rizin';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { readFlowGraph } from '@/lib/rizin/flowGraph';
import { functionAtStart, listingFor, needsOwner, readListing, type ListingTarget } from '@/lib/rizin/listing';
import type { ActivePanel } from '@/stores';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import { useEngineData } from './useEngineData';

const LONG_FUNCTION = 1024;
const KEPT = 128;
const NO_LINES: RzDisasmLine[] = [];

export interface CodeSource {
  rizin: RizinInstance | null;
  revision: number;
  ready: boolean;
  functions: RzFunction[];
  known: boolean;
}

export function useListing(
  { rizin, revision, ready, functions, known }: CodeSource, view: ActivePanel, address: Address, asked: ListingTarget | null,
  inListing: boolean, inGraph: boolean,
) {
  const [settled, setSettled] = useState({ asked, target: asked });
  const target = settled.asked === asked ? settled.target : asked;
  const unsure = needsOwner(view, target);
  const owner = useEngineData(rizin, address, revision,
    async rz => addressValue((await rz.describeFunction(address))?.address), unsure, 'owner', KEPT);
  if (ready) {
    const next = listingFor(view, target, address, functions, known, unsure ? owner.value ?? (owner.loading ? undefined : null) : undefined);
    if (next !== target) setSettled({ asked, target: next });
  }

  const fn = useMemo(() => target?.linear === false ? functionAtStart(target.address, functions) : undefined, [target, functions]);
  const long = !!fn && (fn.realsz || fn.size) > LONG_FUNCTION;
  const read = (linear: boolean) => async (rz: RizinInstance) =>
    readListing(await rz.getFunctionDetails(target!.address, linear));
  const first = useEngineData(rizin, target, revision, read(true), inListing && long, 'first rows', KEPT);
  const whole = useEngineData(rizin, target, revision, read(!!target?.linear),
    target?.linear !== undefined && (inListing || (inGraph && !!fn)), long ? 'long listing' : 'listing', long ? 1 : KEPT);
  const drawn = useEngineData(rizin, target, revision,
    async rz => readFlowGraph(await rz.getFunctionDetails(target!.address, false, true)), inGraph && !!fn, 'graph');
  const listing = whole.last ?? first.last;
  return {
    target, fn, whole: whole.last, reading: whole.loading, graph: drawn,
    lines: listing?.lines ?? NO_LINES,
    report: listing?.report,
    problem: owner.error ?? whole.error ?? listing?.message,
    loading: owner.loading || whole.loading,
  };
}

export type Listing = ReturnType<typeof useListing>;

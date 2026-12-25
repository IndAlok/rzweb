import { useEffect, useState } from 'react';
import { useEngineData, useSettled } from '@/hooks';
import { byteMarks, type ByteMark } from '@/lib/hex/marks';
import type { NamedParts } from '@/lib/hex/names';
import { spansOf, type Spans } from '@/lib/hex/spans';
import { runInTurns } from '@/lib/idle';
import type { RizinInstance } from '@/lib/rizin';

const NONE: Awaited<ReturnType<RizinInstance['dataMarks']>> = [];

// ready says that the bytes are here. they would wait behind the marks of the whole file.
export function useByteMarks(rizin: RizinInstance, revision: number, { bookmarks, offsetOf }: NamedParts, ready: boolean): Spans<ByteMark> {
  // typed bytes change nothing here, so the engine is asked when the typing ended.
  const { value = NONE } = useEngineData(rizin, 'marks', useSettled(revision, 600), instance => instance.dataMarks(), ready);
  const [marks, setMarks] = useState<Spans<ByteMark>>(() => spansOf([]));
  useEffect(() => runInTurns(byteMarks(value, bookmarks, offsetOf), setMarks, true), [value, bookmarks, offsetOf]);
  return marks;
}

import { X } from 'lucide-react';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { headWords, marksOf, noHeader } from '@/lib/firstBytes';
import { cn } from '@/lib/utils';
import { formatSize } from '@/lib/utils/format';
import { projectName } from '../../../mcp/src/names';
import { useFileTaking } from '@/hooks/useFileTaking';

const SHOWN = 96;
const HEAD = 65536;
const places = Array.from({ length: SHOWN }, (_, i) => i);
const hex = (byte: number) => byte.toString(16).padStart(2, '0');

interface Props {
  // the menus, the keys and a button open its dialog.
  input: RefObject<HTMLInputElement | null>;
  file: File | null;
  // what it is when its beginning does not say so.
  found?: string;
  onFile: (file: File) => void;
  onClear: () => void;
}

interface Head {
  file: File;
  bytes?: Uint8Array;
  words?: string;
  problem?: string;
}

// the engine takes longer to arrive than a person to choose. one who needs it hears why it did not.
const prepare = () => void import('@/lib/rizin/RizinLoader').then(({ prepareEngine }) => prepareEngine()).catch(() => undefined);

// a file is dropped or pasted anywhere on the page. the field shows how it begins and says what it is.
export function DropField({ input, file, found, onFile, onClear }: Props) {
  const over = useFileTaking(onFile);
  const [read, setRead] = useState<Head>();
  const head = read && read.file === file ? read : undefined;
  const marks = useMemo(() => head?.bytes && marksOf(head.bytes), [head]);

  useEffect(() => { if (over) prepare(); }, [over]);
  useEffect(() => {
    if (!file) return;
    let active = true;
    file.slice(0, HEAD).arrayBuffer().then((data): Head => ({
      file, bytes: new Uint8Array(data, 0, Math.min(SHOWN, data.byteLength)),
      words: data.byteLength ? headWords(data)?.join(', ') : 'An empty file',
    }), (): Head => ({ file, problem: 'The browser cannot read this file. It was moved or deleted, or it is a folder.' }))
      .then(found => { if (active) setRead(found); });
    return () => { active = false; };
  }, [file]);

  return (
    <div className="relative">
      <label className={cn('block cursor-pointer rounded border bg-sheet px-4 py-3.5 max-sm:px-3', over ? 'border-ink outline outline-1 outline-ink' : 'border-edge hover:border-ink-3')}>
        <input ref={input} type="file" aria-label="File upload" aria-hidden="true" tabIndex={-1} className="sr-only" onClick={prepare}
          onChange={event => {
            const [chosen] = event.target.files ?? [];
            if (chosen) onFile(chosen);
            // the same file can be chosen again.
            event.target.value = '';
          }} />
        <span {...head?.bytes?.length ? { role: 'img', 'aria-label': 'It begins with ' + Array.from(head.bytes, hex).join(' ') } : { 'aria-hidden': true }}
          translate="no" className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-[3px] font-mono text-2xs max-sm:gap-0.5">
          {places.map(i => {
            const byte = head?.bytes?.[i];
            const mark = marks?.[i];
            return (
              <span key={i} className={cn('grid h-5 place-items-center rounded-[1px] border border-rule text-ink-2 sm:h-[21px]', !mark && 'forced-colors:[border-color:GrayText]',
                byte === 0 && 'text-ink-3', mark === 'says' && 'border-func text-func',
                mark === 'magic' && 'border-ink bg-ink text-sheet forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none')}>
                {byte !== undefined && hex(byte)}
              </span>
            );
          })}
        </span>
        {/* both states have two lines, so that nothing below moves. */}
        <span className="mt-3 flex items-baseline gap-3 pr-7">
          {file ? <>
            <span translate="no" className="min-w-0 flex-1 truncate font-mono font-semibold" title={projectName(file.name)}>{projectName(file.name)}</span>
            <span translate="no" className="shrink-0 font-mono text-xs text-ink-3">{formatSize(file.size)}</span>
          </> : over ? <b className="font-semibold">Let it go to look inside</b> : <>
            <span className="pointer-coarse:hidden"><b className="font-semibold">Drop a file here</b><span className="text-ink-2">, or paste it</span></span>
            <b className="hidden font-semibold pointer-coarse:inline">Tap to choose a file</b>
          </>}
        </span>
        <span role={head?.problem ? 'alert' : undefined} className={cn('block', head?.problem ? 'text-danger' : 'text-ink-2')}>
          {file ? <><span className="sr-only">Header preview </span>{head ? head.problem ?? head.words ?? found ?? noHeader : 'Reading…'}</> : 'Programs, libraries, archives, firmware and raw images.'}
        </span>
      </label>
      {file && (
        <button type="button" aria-label="Clear file" title="Clear file" onClick={onClear}
          className="absolute bottom-8 right-2.5 grid h-7 w-7 place-items-center rounded text-ink-2 hover:bg-line hover:text-ink pointer-coarse:bottom-6 pointer-coarse:right-0 pointer-coarse:h-11 pointer-coarse:w-11">
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

import { Copy } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui';
import { copyText } from '@/lib/copy';
import { byteValues, type ByteValue } from '@/lib/hex/values';
import { composes } from '@/lib/shortcuts';
import { useShownBytes, type HexPane } from '@/lib/shownBytes';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores';
import { byteOrders } from './searchEntries';

function useByteOrder(pane: HexPane) {
  const chosen = useUIStore(state => state.bigEndian);
  const { big: own = false } = useShownBytes(pane) ?? {};
  return { own, big: chosen ?? own };
}

export function ByteOrder({ pane }: { pane: HexPane }) {
  const { own, big } = useByteOrder(pane);
  const choose = useUIStore(state => state.setBigEndian);
  return <Button variant="ghost" size="sm" className="h-6 px-2" title={byteOrders(big)} onClick={() => choose(big === own ? !big : null)}>{big ? 'BE' : 'LE'}</Button>;
}

// everything that the bytes from the cursor on can mean.
export function ValueTable({ pane }: { pane: HexPane }) {
  const { big } = useByteOrder(pane);
  const shown = useShownBytes(pane);
  const values = useMemo(() => byteValues(shown?.bytes ?? new Uint8Array(0), big), [shown?.bytes, big]);
  const [typing, setTyping] = useState<{ name: string; text: string; problem?: string } | null>(null);
  // one row takes the tab key, the arrows go to the others.
  const [row, setRow] = useState(0);
  const body = useRef<HTMLTableSectionElement>(null);
  if (!shown) return null;
  const { cursor, write } = shown;

  const edit = ({ name, text, start = text ?? '' }: ByteValue) => { if (write && text !== null) setTyping({ name, text: start }); };
  const leave = () => {
    setTyping(null);
    body.current?.rows[row]?.focus();
  };
  const commit = async (value: ByteValue) => {
    if (!typing || !write) return;
    const bytes = value.parse(typing.text);
    if (typeof bytes === 'string') return setTyping({ ...typing, problem: bytes });
    leave();
    await write(cursor, bytes);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    if (!(event.target instanceof HTMLTableRowElement) || event.altKey) return;
    const at = event.target.sectionRowIndex;
    const next = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? values.length - 1 : null;
    if (next !== null && values[next]) {
      setRow(next);
      body.current!.rows[next].focus();
    } else if (event.key === 'Enter') edit(values[at]);
    else if (event.key.toLowerCase() === 'c' && (event.ctrlKey || event.metaKey)) void copyText(values[at].text ?? '');
    else if (next === null) return;
    event.preventDefault();
  };

  return (
    <table translate="no" className="w-full table-fixed">
      <colgroup><col className="w-[72px]" /><col /><col className="w-6 pointer-coarse:w-11" /></colgroup>
      <tbody ref={body} onKeyDown={onKeyDown}>
        {values.map((value, i) => (
          <tr key={value.name} tabIndex={i === row ? 0 : -1} onFocus={() => setRow(i)} className="group/value h-5 align-top focus-visible:-outline-offset-1 pointer-coarse:h-9">
            <td className="text-ink-2 pointer-coarse:leading-9">{value.name}</td>
            <td className="select-text font-mono text-xs leading-5 pointer-coarse:leading-9">
              {typing?.name === value.name ? <>
                <input autoFocus aria-label={'New value as ' + value.name} aria-invalid={!!typing.problem} className="field sm w-full px-1" value={typing.text} autoComplete="off" autoCapitalize="none" spellCheck={false}
                  onChange={({ target }) => setTyping({ name: value.name, text: target.value })} onBlur={() => setTyping(null)}
                  onKeyDown={event => {
                    if (composes(event.nativeEvent)) return;
                    if (event.key === 'Enter') void commit(value);
                    else if (event.key === 'Escape') leave();
                    else return;
                    event.preventDefault();
                    event.stopPropagation();
                  }} />
                {typing.problem && <p role="alert" className="font-sans leading-5 text-danger">{typing.problem}</p>}
              </> : value.text === null ? <span className="text-ink-3">—</span>
                : <span title={value.text.length > 24 ? value.text : write ? 'Click to change' : undefined} onClick={() => edit(value)}
                  className={cn('block truncate', value.name.startsWith('utf') && 'text-text', write && 'cursor-text decoration-dotted underline-offset-2 hover:underline')}>{value.text}</span>}
            </td>
            <td>{value.text !== null && (
              <button type="button" tabIndex={-1} aria-label={'Copy ' + value.name} title="Copy" onClick={() => void copyText(value.text!)}
                className="grid h-5 w-5 place-items-center rounded-sm text-ink-3 opacity-0 hover:bg-line hover:text-ink group-focus-within/value:opacity-100 group-hover/value:opacity-100 pointer-coarse:h-9 pointer-coarse:w-11 pointer-coarse:opacity-100">
                <Copy size={12} strokeWidth={1.5} aria-hidden="true" />
              </button>
            )}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// the values inside of the view, for a frame that does not show them.
export function ByteValues({ pane, below }: { pane: HexPane; below: boolean }) {
  return (
    <aside aria-label="Inspector" className={cn('shrink-0 overflow-y-auto overscroll-contain border-rule bg-sheet px-3 pb-3', below ? 'h-2/5 border-t' : 'w-[300px] border-l')}>
      <div className="flex h-8 items-center justify-between"><h2 className="font-semibold">Values</h2><ByteOrder pane={pane} /></div>
      <ValueTable pane={pane} />
    </aside>
  );
}

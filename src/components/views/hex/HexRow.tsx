import { memo } from 'react';
import { LETTERS, LOOKS } from '@/lib/hex/looks';
import type { ByteName } from '@/lib/hex/names';
import { byteAt, type HexShape } from '@/lib/hex/shape';
import { HEX } from '@/lib/hex/text';

const COLUMNS = Array.from({ length: 32 }, (_, column) => column);
const NAMES = { section: 'text-ink-3', function: 'text-func', library: 'text-lib', bookmark: 'text-ink', record: 'text-ink-2', string: 'text-text' };
// so many names of a row are written out where there is room.
const WRITTEN = 3;
// with fewer characters than the first a name says nothing. with fewer than the second there is only one, and it starts with what tells it apart.
const [LEAST, SHORT] = [4, 18];

interface HexRowProps {
  // the ids of the bytes start with it.
  id: string;
  index: number;
  offset: number;
  top: number;
  shape: HexShape;
  // one character for each byte. none while they are read.
  bytes?: string;
  length: number;
  // a bit for each byte that is another one than in the opened file.
  changed: number;
  // columns. from and to are the same without a selection.
  cursor: number;
  from: number;
  to: number;
  // more columns, as from-to pairs. a mark has its kind behind them.
  found: string;
  marked: string;
  names: readonly ByteName[];
  // the characters that are left for them.
  room: number;
  // what the cursor stands on, for a screen reader.
  spoken?: string;
  writable: boolean;
}

// a row whose names say the same is not drawn again, though its list is a new one with every name that is added elsewhere.
const sameNames = (a: readonly ByteName[], b: readonly ByteName[]) => a === b || (a.length === b.length && a.every(({ at, kind, name }, i) => at === b[i].at && kind === b[i].kind && name === b[i].name));
const same = (a: HexRowProps, b: HexRowProps) => (Object.keys(b) as (keyof HexRowProps)[]).every(key => key === 'names' ? sameNames(a.names, b.names) : a[key] === b[key]);

const pairs = (text: string) => text ? text.split(' ').map(pair => pair.split('-')).map(([from, to, kind]) => ({ from: Number(from), to: Number(to), kind })) : [];

export const HexRow = memo(function HexRow({ id, index, offset, top, shape, bytes, length, changed, cursor, from, to, found, marked, names, room, spoken, writable }: HexRowProps) {
  const { digits, textAt } = shape;
  const address = offset.toString(16).padStart(digits, '0');
  const zeros = offset ? digits - offset.toString(16).length : digits - 1;
  const on = (column: number) => column === cursor || (column >= from && column < to);
  const look = (column: number) => (bytes ? changed >>> column & 1 ? 'text-danger underline underline-offset-2' : LOOKS[bytes.charCodeAt(column)] : 'text-ink-3') + (on(column) ? ' byte-on' : '');
  // one animation for a row, a browser needs long for one in every cell.
  const late = bytes ? '' : ' late';
  // the same columns in the bytes and in the text.
  const grounds = (key: string, look: string, start: number, end: number) => [
    <i key={key} className={'byte-ground ' + look} style={{ left: byteAt(shape, start) + 'ch', width: byteAt(shape, end - 1) + 2 - byteAt(shape, start) + 'ch' }} />,
    textAt !== null && <i key={key + 't'} className={'byte-ground ' + look} style={{ left: textAt + start + 'ch', width: end - start + 'ch' }} />,
  ];

  const written = names.slice(0, room < SHORT ? 1 : WRITTEN);
  const letters: { text: string; look: string; on: boolean }[] = [];
  if (textAt !== null) for (let i = 0; i < length; i++) {
    const [text, shown] = [bytes ? LETTERS[bytes.charCodeAt(i)] : '·', look(i)];
    const last = letters[letters.length - 1];
    if (last?.look === shown) last.text += text; else letters.push({ text, look: shown, on: on(i) });
  }

  const pair = (column: number) => bytes ? HEX[bytes.charCodeAt(column)] : '··';
  // for the mouse only: a reader would say it after every byte.
  const tip = writable && bytes ? 'Double-click to edit' : undefined;

  return (
    <div role="row" aria-rowindex={index + 1} className="byte-row" style={{ top }}>
      {cursor >= 0 && <i className="byte-ground inset-x-0 bg-line" />}
      {pairs(marked).map(({ from: start, to: end, kind }, i) => grounds('m' + i, 'byte-mark ' + kind, start, end))}
      {pairs(found).map(({ from: start, to: end }, i) => grounds('f' + i, 'byte-found', start, end))}
      {to > from && grounds('on', 'byte-range', from, to)}
      {cursor >= 0 && grounds('at', to > from ? 'byte-at inside' : 'byte-at', cursor, cursor + 1)}
      <span role="rowheader" data-at={offset} className={'byte-offset ' + (cursor >= 0 ? 'text-ink' : 'text-ink-2')}>
        <span className={cursor >= 0 ? undefined : 'text-ink-3'}>{address.slice(0, zeros)}</span>{address.slice(zeros)}
      </span>
      <span role="presentation" className={'byte-cells' + late}>
        {COLUMNS.slice(0, length).map(column => (
          <span key={column} id={id + (offset + column)} role="gridcell" aria-selected={on(column)} aria-label={column === cursor ? spoken : undefined}
            title={column === cursor ? undefined : tip} className={look(column) + (column && column % 8 === 0 ? ' ml-[1ch]' : '')}>
            {column === cursor && tip ? <span aria-hidden="true" title={tip}>{pair(column)}</span> : pair(column)}
          </span>
        ))}
      </span>
      {textAt !== null && <span aria-hidden="true" className={'byte-text' + late}>
        {letters.map(({ text, look: shown, on: selected }, i) => <span key={i} data-selected={selected || undefined} className={shown}>{text}</span>)}
      </span>}
      {names.length > 0 && room >= LEAST && <span role="gridcell" className="byte-names">
        {written.map(({ at, kind, name }, i) => {
          const text = kind === 'string' ? `"${name}"` : name;
          return <span key={i} data-at={at} title={text} className={'min-w-[4ch] truncate ' + NAMES[kind]}>{room < SHORT ? text.replace(/^sym\.(imp\.)?(?=.)/, '') : text}</span>;
        })}
        {names.length > written.length && <span className="shrink-0 text-ink-3" title={names.slice(written.length).map(({ name }) => name).join('\n')}>+{names.length - written.length}</span>}
      </span>}
    </div>
  );
}, same);

import { memo } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';
import { codeTokens, markFound, type CodeNames } from '@/lib/rizin/decompiled';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import { turnsLine } from '@/lib/visibleText';
import { addressParts, EDGE, hues } from './listingLook';
import { RowLink } from './RowLink';

// what all lines of a decompiled function have in common.
export interface CodeLook {
  // the ids of the rows start with it.
  id: string;
  names: CodeNames;
  // in characters. an address of 0 hides the margin.
  numbers: number;
  address: number;
  rowHeight: number;
  // in small letters.
  term: string;
}

interface Props {
  text: string;
  index: number;
  address: Address | null;
  look: CodeLook;
  current: boolean;
  picked: boolean;
  // belongs to the instruction that the page shows.
  marked: boolean;
}

export const CodeLine = memo(function CodeLine({ text, index, address, look, current, picked, marked }: Props) {
  const { id, names, numbers, address: margin, rowHeight, term } = look;
  const [zeros, digits] = address === null || !margin ? [] : addressParts(address, false);
  return (
    <div role="row" id={id + index} aria-rowindex={index + 1} aria-selected={current || picked} aria-current={marked ? 'location' : undefined}
      className={cn('absolute inset-x-0 overflow-hidden text-ellipsis whitespace-pre', current ? 'block-cursor' : picked || marked ? 'bg-line' : 'hover:bg-line', turnsLine(text) && 'turned')}
      style={{ top: index * rowHeight, height: rowHeight, paddingLeft: EDGE + 'ch' }}>
      <span role="rowheader" className="inline-block select-none text-right text-ink-3" style={{ width: numbers + 'ch', marginRight: '2ch' }}>{index + 1}</span>
      {margin > 0 && <span role="gridcell" className={cn('inline-block overflow-hidden align-top [text-indent:-2ch]', picked && !current ? 'block-cursor' : 'text-ink-2')} style={{ minWidth: margin - 2 + 'ch', marginRight: '2ch' }}>
        {address !== null && <RowLink stop={current} to={address} data-open="" title={'Open instruction at ' + formatAddressShort(address)}><span aria-hidden="true" className="text-ink-3">0x{zeros}</span>{digits}</RowLink>}
      </span>}
      <span role="gridcell">
        {markFound(codeTokens(text, names), term).map(({ text: piece, hue, to, line, kind, found }, key) => {
          const className = cn(hue && hues[hue], found && 'found');
          return to !== undefined || line !== undefined
            ? <RowLink key={key} stop={current} to={to} data-line={line} title={line === undefined ? `${kind} ${formatAddressShort(to)}` : 'Line ' + (line + 1)} className={className}>{piece}</RowLink>
            : className ? <span key={key} className={className}>{piece}</span> : piece;
        })}
      </span>
    </div>
  );
});

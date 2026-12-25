import { Ellipsis } from 'lucide-react';
import { memo, type CSSProperties, type ReactNode } from 'react';
import { tintOf } from '@/lib/rizin/listing';
import { ARROWS, fitting, holdsNote, longest, MOST_LINES, referenceGroups, type Above } from '@/lib/rizin/listingRows';
import { lineText, type Token } from '@/lib/rizin/operands';
import { cn } from '@/lib/utils';
import { formatAddress, formatAddressShort } from '@/lib/utils/format';
import { turnsLine, visibleLine } from '@/lib/visibleText';
import type { RzDisasmLine } from '@/types/rizin';
import { addressParts, EDGE, hues, notesStart, type ListingLook } from './listingLook';
import { RowLink } from './RowLink';

function Lead({ above, look, stop }: { above: Above; look: ListingLook; stop: boolean }) {
  const { head, signature, labels, from, source } = above;
  const { columns, phone } = look;
  const indent = phone ? EDGE : EDGE + columns.address + (columns.arrows ? ARROWS : 0);
  const room = look.room - indent - 1;
  const named = labels ? fitting(labels.map(label => label + ':'), room) : 0;
  const references = from && referenceGroups(from, room);
  return (
    <div role="gridcell" className="overflow-hidden whitespace-pre" style={{ paddingLeft: indent + 'ch' }}>
      {above.gap && <div className="h-row" />}
      {head && <div className="h-row truncate text-ink-3">
        {head.address === null ? <span className="text-ink-2">No function</span>
          : <RowLink stop={stop} to={head.address} title="Open this function" className="font-semibold text-func">{head.name}{head.continues && ' continues'}</RowLink>}
        {head.facts && '  ' + head.facts}
      </div>}
      {signature && <div className="h-row truncate text-ink-2">{signature}</div>}
      {labels && <div className="h-row truncate text-ink-2">
        {labels.slice(0, named).map((label, i) => <span key={i}>{i > 0 && '  '}<RowLink stop={stop} data-flags="" title="Show in Flags">{label}:</RowLink></span>)}
        {named < labels.length && <RowLink stop={stop} data-flags="" title="Show in Flags"> and {labels.length - named} more</RowLink>}
      </div>}
      {references && <div className="h-row truncate text-ink-3">
        {references.groups.map(({ words, references: refs }, i) => (
          <span key={words}>{i > 0 && ', '}{words} {refs.map(({ addr, type }, at) => (
            <span key={at}>{at > 0 && ', '}<RowLink stop={stop} to={addr} title={`${type} from ${formatAddressShort(addr)}`} className="text-ink-2">{formatAddressShort(addr)}</RowLink></span>
          ))}</span>
        ))}
        {references.more > 0 && <RowLink stop={stop} data-references="" title="Show all in Xrefs" className="text-ink-2"> and {references.more} more</RowLink>}
      </div>}
      {source && <div className="h-row truncate">
        <RowLink stop={stop} data-source="" title={`Show line ${source.at.line} of ${visibleLine(source.at.file)}`} className="text-code-comment">{source.text}</RowLink>
      </div>}
    </div>
  );
}

// the width of the button at the end of the current row.
const MORE = 28;

interface Props {
  line: RzDisasmLine;
  index: number;
  // in rows.
  top: number;
  height: number;
  lead: number;
  above?: Above;
  look: ListingLook;
  current: boolean;
  picked: boolean;
  color?: string;
  // the field that takes the place of the notes.
  editor?: ReactNode;
}

export const ListingLine = memo(function ListingLine({ line, index, top, height, lead, above, look, current, picked, color, editor }: Props) {
  const { offset, bytes, comment } = line;
  const { known, columns, rowHeight, phone } = look;
  const { mnemonic, operands, notes, more } = lineText(line, known);
  const [zeros, digits] = addressParts(offset, phone);
  const start = EDGE + (columns.address ? 0 : columns.arrows ? ARROWS : 0);
  const part = ({ text, hue, to, kind }: Token, key: number) => to === undefined
    ? hue ? <span key={key} className={hues[hue]}>{text}</span> : text
    : <RowLink key={key} stop={current} to={to} title={`${kind} ${formatAddressShort(to)}`} className={hue && hues[hue]}>{text}</RowLink>;
  const several = operands.some(({ text }) => text.includes('\n'));
  const code = operands.map(part);
  const remarks = comment ? comment.split('\n').map(visibleLine) : [];
  if (remarks.length > MOST_LINES) remarks.splice(MOST_LINES - 1, Infinity, '\u2026');
  const said = [remarks.join('\n'), notes.map(({ text }) => text).join('')].filter(Boolean).join('  ');
  const noted = notesStart(line, look);
  const room = look.room - noted;
  const length = longest(said) + 2;
  const shown = !editor && (look.touch || holdsNote(room, length));
  const cut = said !== '' && (!shown || length > room);
  const most = columns.bytes - 2;
  const tint = color && tintOf(color);
  const button = current && !phone && !editor;
  const label = [above?.head?.name, ...above?.labels ?? [], above?.source?.text, formatAddress(offset, 32), [line.disasm.split('\n').map(visibleLine).join(' '), remarks.join(' ')].filter(Boolean).join(' ; ')].filter(Boolean).join(' ');

  return (
    <div role="row" id={look.id + index} data-offset={offset} aria-rowindex={index + 1} aria-selected={current || picked}
      aria-label={label} className={cn('group/line absolute inset-x-0', editor && 'z-10', turnsLine(label + said) && 'turned')} style={{ top: top * rowHeight, height: height * rowHeight }}>
      {above && <Lead above={above} look={look} stop={current} />}
      <div title={cut ? said : undefined} style={{ height: (height - lead) * rowHeight, paddingLeft: start + 'ch', paddingRight: button ? MORE : undefined,
        ...tint && { '--tint': tint, backgroundImage: `linear-gradient(${tint}4d, ${tint}4d)` } } as CSSProperties}
        className={cn('relative overflow-hidden text-ellipsis whitespace-pre', tint && 'tinted', current ? 'block-cursor' : picked ? 'bg-line' : 'group-hover/line:bg-line')}>
        {columns.address > 0 && <span role="gridcell" className={cn('inline-block overflow-hidden align-top [text-indent:-2ch]', picked && !current ? 'block-cursor' : 'text-ink-2')}
          style={{ minWidth: columns.address - 2 + 'ch', marginRight: 2 + (columns.arrows ? ARROWS : 0) + 'ch' }}><span aria-hidden="true" className="text-ink-3">0x{zeros}</span>{digits} </span>}
        {columns.bytes > 0 && <span role="gridcell" title={bytes.length > most ? bytes : undefined} className="inline-block align-top text-ink-3" style={{ width: columns.bytes + 'ch' }}>
          {bytes.length > most ? bytes.slice(0, most - 1) + '\u2026' : bytes} </span>}
        <span role="gridcell">
          {mnemonic.text && <span className={cn('inline-block align-top', mnemonic.hue && hues[mnemonic.hue])} style={{ minWidth: columns.mnemonic + 'ch' }}>{mnemonic.text} </span>}
          {several ? <span className="inline-block align-top">{code}</span> : code}
          {said && !shown && !editor && <span className="text-ink-3">  ;</span>}
          {shown && comment && <span dir="ltr" className="text-ink-3">{'  '}<span className="text-code-comment">; {remarks[0]}{remarks.length > 1 &&
            <span className="absolute top-0 overflow-hidden text-ellipsis" style={{ left: noted + 2 + 'ch', right: 0 }}>{'\n' + remarks.slice(1).join('\n')}</span>}</span></span>}
          {shown && notes.length > 0 && <span dir="ltr" className="text-ink-3">{comment ? '  ' : '  ; '}{notes.map(part)}
            {more > 0 && <RowLink stop={current} data-references="" title="Show all in Xrefs"> and {more} more</RowLink>}</span>}
        </span>
      </div>
      {editor}
      {button && <span role="gridcell" className="pointer-events-none absolute inset-x-0 flex justify-end" style={{ top: lead * rowHeight, height: rowHeight }}>
        <button type="button" data-more="" aria-label="More for this instruction" aria-haspopup="menu" title="More"
          className="block-cursor row-end pointer-events-auto grid place-items-center !shadow-none focus-visible:-outline-offset-2" style={{ width: MORE }}><Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" /></button>
      </span>}
    </div>
  );
});

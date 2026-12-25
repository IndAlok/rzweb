import { Ellipsis } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';
import { tintOf } from '@/lib/rizin/listing';
import { ARROWS, fitting, MOST_LINES, referenceGroups, type Above } from '@/lib/rizin/listingRows';
import { lineText, type Hue, type Token } from '@/lib/rizin/operands';
import { cn } from '@/lib/utils';
import { formatAddress, formatAddressShort, plainText } from '@/lib/utils/format';
import type { RzDisasmLine } from '@/types/rizin';
import { EDGE, notesStart, type ListingLook } from './listingLook';

const hues: Record<Hue, string> = {
  func: 'text-func', lib: 'text-lib', text: 'text-text', data: 'text-data', ext: 'text-ext', flow: 'text-flow', 'ink-2': 'text-ink-2', 'ink-3': 'text-ink-3',
};

// the listing acts on a click by these attributes, so that its rows need no functions of their own.
interface LinkProps {
  // reached with the tab key, in the current row only.
  stop: boolean;
  title: string;
  to?: Address;
  'data-flags'?: string;
  'data-references'?: string;
  className?: string;
  children: ReactNode;
}

const Link = ({ stop, to, className, ...rest }: LinkProps) =>
  <span role="link" tabIndex={stop ? 0 : -1} data-to={to} className={cn('cursor-pointer hover:underline focus-visible:-outline-offset-2', className)} {...rest} />;

// eight digits are enough to tell the lines of a function apart. the whole address is in the name of the row.
function addressParts(address: Address, phone: boolean) {
  const text = formatAddress(address, 32).slice(2);
  const digits = text.replace(/^0+(?=.)/, '');
  if (!phone) return [text.slice(0, text.length - digits.length), digits];
  return ['', digits.length > 8 ? '\u2026' + digits.slice(-7) : digits];
}

function Lead({ above, look, stop }: { above: Above; look: ListingLook; stop: boolean }) {
  const { head, signature, labels, from } = above;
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
          : <Link stop={stop} to={head.address} title="Open this function" className="font-semibold text-func">{head.name}{head.continues && ' continues'}</Link>}
        {head.facts && '  ' + head.facts}
      </div>}
      {signature && <div className="h-row truncate text-ink-2">{signature}</div>}
      {labels && <div className="h-row truncate text-ink-2">
        {labels.slice(0, named).map((label, i) => <span key={i}>{i > 0 && '  '}<Link stop={stop} data-flags="" title="Show in Flags">{label}:</Link></span>)}
        {named < labels.length && <Link stop={stop} data-flags="" title="Show in Flags"> and {labels.length - named} more</Link>}
      </div>}
      {references && <div className="h-row truncate text-ink-3">
        {references.groups.map(({ words, references: refs }, i) => (
          <span key={words}>{i > 0 && ', '}{words} {refs.map(({ addr, type }, at) => (
            <span key={at}>{at > 0 && ', '}<Link stop={stop} to={addr} title={`${type} from ${formatAddressShort(addr)}`} className="text-ink-2">{formatAddressShort(addr)}</Link></span>
          ))}</span>
        ))}
        {references.more > 0 && <Link stop={stop} data-references="" title="Show all in Xrefs" className="text-ink-2"> and {references.more} more</Link>}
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
    : <Link key={key} stop={current} to={to} title={`${kind} ${formatAddressShort(to)}`} className={hue && hues[hue]}>{text}</Link>;
  const several = operands.some(({ text }) => text.includes('\n'));
  const code = operands.map(part);
  const remarks = comment ? comment.split('\n').map(plainText) : [];
  if (remarks.length > MOST_LINES) remarks.splice(MOST_LINES - 1, Infinity, '\u2026');
  const shown = columns.notes && !editor;
  const said = [remarks.join('\n'), notes.map(({ text }) => text).join('')].filter(Boolean).join('  ');
  const cut = said !== '' && (!columns.notes || notesStart(line, look) + said.length > look.room);
  const most = columns.bytes - 2;
  const tint = color && tintOf(color) + '4d';
  const button = current && !phone && !editor;

  return (
    <div role="row" id={look.id + index} data-offset={offset} aria-rowindex={index + 1} aria-selected={current || picked}
      aria-label={[above?.head?.name, ...above?.labels ?? [], formatAddress(offset, 32), [plainText(line.disasm), comment].filter(Boolean).join(' ; ')].filter(Boolean).join(' ')}
      className={cn('group/line absolute inset-x-0', editor && 'z-10')} style={{ top: top * rowHeight, height: height * rowHeight }}>
      {above && <Lead above={above} look={look} stop={current} />}
      <div title={cut ? said : undefined} style={{ height: (height - lead) * rowHeight, paddingLeft: start + 'ch', paddingRight: button ? MORE : undefined, backgroundImage: tint && `linear-gradient(${tint}, ${tint})` }}
        className={cn('relative overflow-hidden text-ellipsis whitespace-pre', tint && 'tinted', current ? 'block-cursor' : picked ? 'bg-line' : 'group-hover/line:bg-line')}>
        {columns.address > 0 && <span role="gridcell" className={cn('inline-block overflow-hidden align-top [text-indent:-2ch]', picked && !current ? 'block-cursor' : 'text-ink-2')}
          style={{ width: columns.address - 2 + 'ch', marginRight: 2 + (columns.arrows ? ARROWS : 0) + 'ch' }}><span className="text-ink-3">0x{zeros}</span>{digits} </span>}
        {columns.bytes > 0 && <span role="gridcell" title={bytes.length > most ? bytes : undefined} className="inline-block align-top text-ink-3" style={{ width: columns.bytes + 'ch' }}>
          {bytes.length > most ? bytes.slice(0, most - 1) + '\u2026' : bytes} </span>}
        <span role="gridcell">
          {mnemonic.text && <span className={cn('inline-block align-top', mnemonic.hue && hues[mnemonic.hue])} style={{ minWidth: columns.mnemonic + 'ch' }}>{mnemonic.text} </span>}
          {several ? <span className="inline-block align-top">{code}</span> : code}
          {said && !columns.notes && <span className="text-ink-3">  ;</span>}
          {shown && comment && <span dir="ltr" className="text-ink-3">{'  '}<span className="text-code-comment">; {remarks[0]}{remarks.length > 1 &&
            <span className="absolute top-0 overflow-hidden text-ellipsis" style={{ left: notesStart(line, look) + 2 + 'ch', right: 0 }}>{'\n' + remarks.slice(1).join('\n')}</span>}</span></span>}
          {shown && notes.length > 0 && <span dir="ltr" className="text-ink-3">{comment ? '  ' : '  ; '}{notes.map(part)}
            {more > 0 && <Link stop={current} data-references="" title="Show all in Xrefs"> and {more} more</Link>}</span>}
        </span>
      </div>
      {editor}
      {button && <span role="gridcell" className="pointer-events-none absolute inset-x-0 flex justify-end" style={{ top: lead * rowHeight, height: rowHeight }}>
        <button type="button" data-more="" aria-label="More for this instruction" aria-haspopup="menu" title="More"
          className="block-cursor pointer-events-auto sticky right-0 grid place-items-center focus-visible:-outline-offset-2" style={{ width: MORE }}><Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" /></button>
      </span>}
    </div>
  );
});

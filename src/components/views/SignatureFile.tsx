import { useState } from 'react';
import { Button } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { addressValue } from '../../../mcp/src/location';
import type { SignatureReceipt } from '../../../mcp/src/signatures';
import type { Attaching } from './useAttaching';

const step = 100;
const count = (number: number, noun: string, many = noun + 's') => `${number.toLocaleString('en')} ${number === 1 ? noun : many}`;

function outcome({ changed, matches, merged, replaced, targets }: SignatureReceipt, before: boolean) {
  if (!changed) return `${before ? 'Nothing new' : 'Nothing'} matched.${targets ? ` This pack has signatures for ${targets.join(', ')}.` : ''}`;
  return `${count(matches.length, 'function')} matched.${merged ? ` ${count(merged, 'function')} became part of a longer one.` : ''}${replaced ? ` ${count(replaced, 'name')} of the debug file ${replaced === 1 ? 'was' : 'were'} replaced, as Rizin does it. Undo brings ${replaced === 1 ? 'it' : 'them'} back.` : ''}`;
}

// what a signature file or a pack is, and what it named.
export function SignatureFile({ rizin, file, attaching: { busy, work }, onSeek }: { rizin: RizinInstance; file: ListedFile; attaching: Attaching; onSeek: (address: Address) => void }) {
  const [last, setLast] = useState<{ receipt: SignatureReceipt; before: boolean }>();
  const [limit, setLimit] = useState(step);
  const { pack, matched } = file;
  // an undo takes back what the file had matched.
  const shown = last && (!last.receipt.changed || matched) ? last : undefined;
  const apply = () => work('Applying ' + file.path + '…', async () => {
    setLast(undefined);
    setLimit(step);
    setLast({ receipt: await rizin.applySignatures(file.path), before: !!matched });
  });
  return <>
    {pack && <span className="text-ink-2 [overflow-wrap:anywhere]" title={pack.source}><VisibleText text={`${pack.name} ${pack.version}, for Rizin ${pack.engine}, license ${pack.license}`} /></span>}
    {!!matched && <span>{count(matched, 'match', 'matches')}</span>}
    {!!file.signatures && file.stored && <Button size="sm" variant="outline" disabled={!!busy} aria-label={'Apply signatures of ' + file.path}
      title="Gives functions the names of the library functions that have the same code" onClick={() => void apply()}>Apply signatures</Button>}
    {shown && <div className="order-last basis-full">
      <p role="status">{outcome(shown.receipt, shown.before)}</p>
      {!!shown.receipt.matches.length && <table aria-label={'Matches of ' + file.path} className="mt-1 text-left text-xs">
        <thead className="text-ink-2"><tr>{['Address', 'Name now', 'Name before', 'Signature'].map(title => <th key={title} scope="col" className="pr-4 font-normal">{title}</th>)}</tr></thead>
        <tbody translate="no" className="font-mono [&_td]:pr-4 [&_td]:align-top [&_td]:[overflow-wrap:anywhere]">
          {shown.receipt.matches.slice(0, limit).map(({ address, name, previous, signature }) => <tr key={address + signature}>
            <td><button type="button" className="min-h-row text-flow hover:underline" onClick={() => onSeek(addressValue(address)!)}>{address}</button></td>
            {[name, previous, signature].map((text, i) => <td key={i}><VisibleText text={text} /></td>)}
          </tr>)}
        </tbody>
      </table>}
      {shown.receipt.matches.length > limit && <Button size="sm" variant="outline" onClick={() => setLimit(limit + step)}>Show {Math.min(step, shown.receipt.matches.length - limit)} more</Button>}
    </div>}
  </>;
}

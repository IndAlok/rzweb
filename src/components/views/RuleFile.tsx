import { useState } from 'react';
import { Button } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { counted } from '@/lib/utils/format';
import { addressValue } from '../../../mcp/src/location';
import type { SearchReceipt } from '../../../mcp/src/yara';
import { takesBack, type Attaching } from './useAttaching';

const step = 100;
const found = (count: number) => count ? counted(count, 'match', 'matches') : 'No matches';

export function RuleFile({ rizin, file, attaching: { busy, work }, onSeek, onEdit }: { rizin: RizinInstance; file: ListedFile; attaching: Attaching; onSeek: (address: Address) => void; onEdit: () => void }) {
  const [last, setLast] = useState<{ receipt: SearchReceipt; sha256: string }>();
  const [limit, setLimit] = useState(step);
  const { rules = 0, matched, sha256 } = file;
  const shown = last?.sha256 === sha256 && last.receipt.matches.length === (matched ?? 0) ? last.receipt : undefined;
  const search = () => work('Searching with ' + file.path + '…', async () => {
    setLast(undefined);
    setLimit(step);
    setLast({ receipt: await rizin.searchRules(file.path), sha256 });
  });
  return <>
    <span className="text-ink-2">{counted(rules, 'rule')}</span>
    {!!matched && <span>{found(matched)}</span>}
    {file.stored && <>
      <Button size="sm" variant="outline" disabled={!!busy} aria-label={'Search with the rules of ' + file.path}
        title="Searches the whole file and marks each match with a flag. The matches of the last search go." onClick={() => void search()}>Search with these rules</Button>
      <Button size="sm" variant="ghost" disabled={!!busy} aria-label={'Edit the rules of ' + file.path} onClick={onEdit}>Edit rules</Button>
    </>}
    {shown && <div className="order-last basis-full">
      <p role="status">{found(shown.matches.length)}.{!!shown.matches.length && ' Each is a flag that starts with yara.match.' + takesBack(rizin)}</p>
      {shown.warnings?.map(text => <p key={text} className="text-ink-2 [overflow-wrap:anywhere]"><VisibleText text={text} /></p>)}
      {shown.said && <pre aria-label={'Output of ' + file.path} translate="no" className="max-h-32 overflow-auto whitespace-pre-wrap font-mono text-xs [overflow-wrap:anywhere]"><VisibleText text={shown.said} /></pre>}
      {!!shown.matches.length && <table aria-label={'Matches of ' + file.path} className="mt-1 text-left text-xs">
        <thead className="text-ink-2"><tr>{['Address', 'Rule', 'String', 'Bytes'].map(title => <th key={title} scope="col" className="pr-4 font-normal">{title}</th>)}</tr></thead>
        <tbody translate="no" className="font-mono [&_td]:pr-4 [&_td]:align-top [&_td]:[overflow-wrap:anywhere]">
          {shown.matches.slice(0, limit).map(({ rule, string, address, file_offset, size }, index) => <tr key={index}>
            <td>{address ? <button type="button" className="min-h-row text-flow hover:underline" onClick={() => onSeek(addressValue(address)!)}>{address}</button>
              : <span title="These bytes are not mapped, so they have no address">{file_offset} in the file</span>}</td>
            <td><VisibleText text={rule} /></td><td>{string && <VisibleText text={'$' + string} />}</td><td>{size.toLocaleString('en')}</td>
          </tr>)}
        </tbody>
      </table>}
      {shown.matches.length > limit && <Button size="sm" variant="outline" onClick={() => setLimit(limit + step)}>Show {Math.min(step, shown.matches.length - limit)} more</Button>}
    </div>}
  </>;
}

import { useState } from 'react';
import { Button } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { counted } from '@/lib/utils/format';
import { addressValue } from '../../../mcp/src/location';
import type { RegisterReceipt } from '../../../mcp/src/svd';
import type { Attaching } from './useAttaching';

const step = 100;

// which microcontroller an svd file describes, and the registers that it named.
export function RegisterFile({ rizin, file, attaching: { busy, work }, onSeek }: { rizin: RizinInstance; file: ListedFile; attaching: Attaching; onSeek: (address: Address) => void }) {
  const [last, setLast] = useState<RegisterReceipt>();
  const [limit, setLimit] = useState(step);
  const { device, registers } = file;
  // an undo takes the registers back.
  const shown = registers ? last : undefined;
  const load = () => work('Loading ' + file.path + '…', async () => {
    setLast(undefined);
    setLimit(step);
    setLast(await rizin.loadRegisters(file.path));
  });
  return <>
    <span className="text-ink-2 [overflow-wrap:anywhere]"><VisibleText text={device ? 'Registers of ' + device : 'Register description'} /></span>
    {!!registers && <span>{counted(registers, 'register')} loaded</span>}
    {file.stored && <Button size="sm" variant="outline" disabled={!!busy} aria-label={'Load registers of ' + file.path}
      title="Names the addresses of the registers, so that the listing shows which ones the code uses" onClick={() => void load()}>Load registers</Button>}
    {shown && <div className="order-last basis-full">
      <p role="status">{shown.added
        ? `${counted(shown.added, 'register')} added to the flag space svd. Undo takes them back.`
        : 'All registers of this file were there already.'}</p>
      <table aria-label={'Peripherals of ' + file.path} className="mt-1 text-left text-xs">
        <thead className="text-ink-2"><tr>{['First register', 'Peripheral', 'Registers'].map(title => <th key={title} scope="col" className="pr-4 font-normal">{title}</th>)}</tr></thead>
        <tbody translate="no" className="font-mono [&_td]:pr-4 [&_td]:align-top [&_td]:[overflow-wrap:anywhere]">
          {shown.peripherals.slice(0, limit).map(({ address, name, registers: count }) => <tr key={name}>
            <td><button type="button" className="min-h-row text-flow hover:underline" onClick={() => onSeek(addressValue(address)!)}>{address}</button></td>
            <td><VisibleText text={name} /></td><td>{count.toLocaleString()}</td>
          </tr>)}
        </tbody>
      </table>
      {shown.peripherals.length > limit && <Button size="sm" variant="outline" onClick={() => setLimit(limit + step)}>Show {Math.min(step, shown.peripherals.length - limit)} more</Button>}
    </div>}
  </>;
}

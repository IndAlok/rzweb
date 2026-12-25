import { Button } from '@/components/ui';
import { address64 } from '@/lib/rizin/mappedPage';
import { parseLocation } from '@/lib/rizin/navigation';
import type { RegionDraft } from '@/lib/rizin/rawMapping';

// how many of them can be changed by hand.
const EDITABLE = 64;

export function RawRegions({
  rows,
  base,
  length,
  onChange,
  disabled,
}: {
  rows: RegionDraft[];
  base: string;
  length: number;
  onChange: (rows: RegionDraft[]) => void;
  disabled: boolean;
}) {
  const hex = (n: number) => '0x' + n.toString(16);
  function split() {
    const next = rows.length ? [...rows] : [{ offset: '0', address: base, size: hex(length) }];
    const last = next[next.length - 1];
    const size = parseLocation(last.size) ?? 0;
    const offset = parseLocation(last.offset) ?? 0;
    const address = address64((next.length === 1 ? base : last.address).trim());
    // the bytes behind the last region come first. without any, it is cut in half.
    const rest = Math.max(length - offset - size, 0);
    const kept = rest ? size : Math.floor(size / 2) || size;
    if (kept !== size) next[next.length - 1] = { ...last, size: hex(kept) };
    next.push({
      offset: hex(offset + kept),
      address: address ? address64((BigInt(address) + BigInt(kept)).toString()) ?? '' : '',
      size: hex(rest || size - kept || 1),
      overlay: last.overlay,
    });
    onChange(next);
  }
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-2">
      <p className="text-xs text-ink-2">
        Raw mode skips format detection.{' '}
        {rows.length
          ? 'Use decimal or 0x values. Leave gaps for unmapped bytes. File ranges must be in order. An overlay can lie over other regions and use any part of the file. The last one in this list is on top.'
          : 'The whole file starts at the selected address.'}
      </p>
      {rows.length > EDITABLE && <p>{rows.length.toLocaleString()} regions between {base} and {rows[rows.length - 1].address}.</p>}
      {rows.length > 0 && rows.length <= EDITABLE && (
        <table className="w-full table-fixed text-left">
          <thead>
            <tr>{['File offset', 'Virtual address', 'Length'].map(title => <th key={title} scope="col" className="pb-1 font-normal">{title}</th>)}<th scope="col" className="w-16 pb-1 font-normal">Overlay</th><td className="w-[72px]" /></tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {(['offset', 'address', 'size'] as const).map(field => (
                  <td key={field} className="pb-1 pr-1.5">
                    <input className="field sm w-full min-w-0 font-mono text-xs" aria-label={`Region ${index + 1} ${field}`}
                      value={index === 0 && field === 'address' ? base : row[field]} disabled={index === 0 && field !== 'size'}
                      onChange={event => onChange(rows.map((other, i) => index === i ? { ...other, [field]: event.target.value } : other))} />
                  </td>
                ))}
                <td className="pb-1">
                  <input type="checkbox" className="h-3.5 w-3.5 pointer-coarse:h-5 pointer-coarse:w-5" aria-label={`Region ${index + 1} is an overlay`}
                    checked={!!row.overlay} disabled={!index}
                    onChange={event => onChange(rows.map((other, i) => index === i ? { ...other, overlay: event.target.checked } : other))} />
                </td>
                <td className="pb-1">
                  {index > 0 && <Button type="button" size="sm" variant="ghost" aria-label={`Remove region ${index + 1}`}
                    onClick={() => onChange(rows.filter((_, i) => i !== index))}>Remove</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={split} disabled={rows.length >= EDITABLE || length < 2}>{rows.length ? 'Add region' : 'Split mapping'}</Button>
        {rows.length > 0 && <Button type="button" size="sm" variant="outline" onClick={() => onChange([])}>Map whole file</Button>}
      </div>
    </fieldset>
  );
}

import { address64 } from '@/lib/rizin/mappedPage';
import { parseLocation } from '@/lib/rizin/navigation';
import type { RegionDraft } from '@/lib/rizin/rawMapping';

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
    <fieldset disabled={disabled} className="space-y-2">
      <p>
        Raw mode skips format detection.{' '}
        {rows.length
          ? 'Use decimal or 0x values. Leave gaps for unmapped bytes. File ranges must be in order. An overlay can lie over other regions and use any part of the file. The last one in this list is on top.'
          : 'The whole file starts at the selected address.'}
      </p>
      {rows.length > 0 && (
        <div className="grid grid-cols-[1fr_1fr_1fr_auto_auto] gap-1 items-center">
          <span>File offset</span>
          <span>Virtual address</span>
          <span>Length</span>
          <span>Overlay</span>
          <span />
          {rows.map((row, index) => (
            <div className="contents" key={index}>
              {(['offset', 'address', 'size'] as const).map((field) => (
                <input
                  key={field}
                  className="w-full min-w-0 rounded border bg-background p-1 font-mono disabled:opacity-60"
                  aria-label={`Region ${index + 1} ${field}`}
                  value={index === 0 && field === 'address' ? base : row[field]}
                  disabled={index === 0 && field !== 'size'}
                  onChange={(e) =>
                    onChange(rows.map((r, i) => (index === i ? { ...r, [field]: e.target.value } : r)))
                  }
                />
              ))}
              <input
                type="checkbox"
                aria-label={`Region ${index + 1} is an overlay`}
                checked={Boolean(row.overlay)}
                disabled={!index}
                onChange={(e) =>
                  onChange(rows.map((r, i) => (index === i ? { ...r, overlay: e.target.checked } : r)))
                }
              />
              {index ? (
                <button
                  type="button"
                  aria-label={`Remove region ${index + 1}`}
                  onClick={() => onChange(rows.filter((_, i) => i !== index))}
                >
                  Remove
                </button>
              ) : (
                <span />
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          className="underline disabled:opacity-50"
          onClick={split}
          disabled={rows.length >= 32 || length < 2}
        >
          {rows.length ? 'Add region' : 'Split mapping'}
        </button>
        {rows.length > 0 && (
          <button type="button" className="underline" onClick={() => onChange([])}>
            Map whole file
          </button>
        )}
      </div>
    </fieldset>
  );
}

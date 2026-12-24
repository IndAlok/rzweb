import { copyRange, rangeFormats, type ByteRange, type RangeFormat } from '@/lib/copyRange';

export function CopyRange(range: ByteRange) {
  return (
    <select value="" aria-label="Copy or save range" className="field sm" onChange={event => void copyRange(range, event.target.value as RangeFormat)}>
      <option value="">Copy or save</option>
      {rangeFormats.map(([format, label]) => <option key={format} value={format}>{label}</option>)}
    </select>
  );
}

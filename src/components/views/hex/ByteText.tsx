import { Copy } from 'lucide-react';
import { Button, Select } from '@/components/ui';
import { copyText } from '@/lib/copy';
import { decoded, decoders, type Decoder } from '@/lib/hex/decoded';
import { countText } from '@/lib/hex/text';
import { useShownBytes, type HexPane } from '@/lib/shownBytes';
import { useUIStore } from '@/stores';

export function ByteText({ pane }: { pane: HexPane }) {
  const encoding = useUIStore(state => state.decoder);
  const choose = useUIStore(state => state.setDecoder);
  const shown = useShownBytes(pane);
  if (!shown) return null;
  const { from, to, selection, bytes } = shown;
  const many = to - from > 1;
  const source = many ? selection : bytes;
  const cut = many && !!source && source.length < to - from;
  const { text, shown: visible } = decoded(source ?? new Uint8Array(0), encoding, cut || !many, !many);
  return <>
    <div className="flex items-center gap-1.5">
      <Select className="sm min-w-0 flex-1" aria-label="Read bytes as" value={encoding} onChange={event => choose(event.target.value as Decoder)}>
        {Object.entries(decoders).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </Select>
      <Button variant="ghost" size="icon-sm" aria-label="Copy text" title="Copy" disabled={!text} onClick={() => void copyText(text)}><Copy size={12} strokeWidth={1.5} aria-hidden="true" /></Button>
    </div>
    <p translate="no" data-decoded="" className="mt-1.5 select-text font-mono text-xs leading-5 text-text [overflow-wrap:anywhere]">{visible || <span className="text-ink-3">—</span>}</p>
    {cut && <p className="mt-1 text-ink-2">The first {countText(source.length)} of the selection.</p>}
  </>;
}

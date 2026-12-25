import { ArrowDown, ArrowUp, Binary, EllipsisVertical, Search, X } from 'lucide-react';
import { memo } from 'react';
import { Button, Input, MenuButton, Select, type MenuEntry } from '@/components/ui';
import { PAGE_HITS, textEncodings, type TextEncoding } from '@/lib/rizin/fileSearch';
import { composes } from '@/lib/shortcuts';
import { byteOrders } from './searchEntries';
import { searchKinds, type ByteQuery, type ByteSearch } from './useByteSearch';

const icon = { size: 14, strokeWidth: 1.5, 'aria-hidden': true } as const;
const examples = { hex: '41 ?? 4f', string: 'text…', int: '0x1000', float: '3.14' };

interface HexToolsProps {
  search: ByteSearch;
  size: number;
  wide: boolean;
  more: () => MenuEntry[];
  // whether the values at the cursor are shown.
  values: boolean;
  onValues: () => void;
}

// the one line above the bytes.
export const HexTools = memo(function HexTools({ search, size, wide, more, values, onValues }: HexToolsProps) {
  const { query, matches, done, act } = search;
  const running = done !== null;
  const share = Math.floor((done ?? 0) / size * 100);
  const { kind, encoding, caseInsensitive, intWidth, floatWidth, bigEndian } = query;
  const some = !!matches?.offsets.length && !running;
  const count = running || !matches ? '' : some ? matches.page * PAGE_HITS + matches.index + 1 + '/' + matches.count : 'No matches';
  const beside = count || (done ? share + ' %' : '');
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-rule px-2 py-1">
      <Select className="sm" title="Search type" value={kind} onChange={({ target }) => act.change({ kind: target.value as ByteQuery['kind'] })}>
        {Object.entries(searchKinds).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </Select>
      <div className="relative min-w-0 max-w-[320px] flex-1">
        <Input type="search" aria-label="Search bytes" enterKeyHint="search" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={examples[kind]}
          className="sm font-mono [&::-webkit-search-cancel-button]:hidden" style={beside ? { paddingRight: beside.length + 2 + 'ch' } : undefined} value={query.text}
          onChange={({ target }) => act.change({ text: target.value })}
          onKeyDown={({ key, shiftKey, nativeEvent }) => {
            if (key !== 'Enter' || composes(nativeEvent)) return;
            if (some) act.step(shiftKey ? -1 : 1); else void act.find();
          }} />
        <span role="status" className="pointer-events-none absolute inset-y-0 right-2 flex items-center whitespace-nowrap text-xs tabular-nums text-ink-2">{count}</span>
        {!!done && <span role="progressbar" aria-label="Searched" aria-valuenow={share} className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs tabular-nums text-ink-2">{beside}</span>}
      </div>
      {wide && kind === 'string' && <>
        <Button variant="ghost" size="sm" className="px-1.5" aria-label="Match case" aria-pressed={!caseInsensitive}
          title={caseInsensitive ? 'Case-insensitive (click for case-sensitive)' : 'Case-sensitive (click to ignore case)'}
          onClick={() => act.change({ caseInsensitive: !caseInsensitive })}>Aa</Button>
        <Select className="sm" title="Encoding" value={encoding} onChange={({ target }) => act.change({ encoding: target.value as TextEncoding })}>
          {Object.entries(textEncodings).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </Select>
      </>}
      {wide && (kind === 'int' || kind === 'float') && <>
        <Select className="sm" title="Width" value={kind === 'int' ? intWidth : floatWidth}
          onChange={({ target }) => act.change(kind === 'int' ? { intWidth: Number(target.value) as ByteQuery['intWidth'] } : { floatWidth: Number(target.value) as ByteQuery['floatWidth'] })}>
          {kind === 'int' ? [1, 2, 4, 8].map(width => <option key={width} value={width}>{width}B</option>) : [32, 64].map(width => <option key={width} value={width}>{width}b</option>)}
        </Select>
        <Button variant="ghost" size="sm" className="px-1.5" title={byteOrders(bigEndian)} onClick={() => act.change({ bigEndian: !bigEndian })}>{bigEndian ? 'BE' : 'LE'}</Button>
      </>}
      {/* a double click on the first does not press the second. */}
      {running ? <Button variant="ghost" size="icon-sm" title="Cancel" aria-label="Cancel" onClick={({ detail }) => { if (detail < 2) act.reset(); }}><X {...icon} /></Button>
        : (wide || !some) && <Button variant="ghost" size="icon-sm" title="Search (Enter)" onClick={() => void act.find()}><Search {...icon} /></Button>}
      {(wide || some) && <>
        <Button variant="ghost" size="icon-sm" title="Previous (Shift+Enter)" disabled={!some} onClick={() => act.step(-1)}><ArrowUp {...icon} /></Button>
        <Button variant="ghost" size="icon-sm" title="Next (Enter)" disabled={!some} onClick={() => act.step(1)}><ArrowDown {...icon} /></Button>
      </>}
      <span className="ml-auto" />
      {wide && <Button variant="ghost" size="icon-sm" title="Data inspector" aria-pressed={values} onClick={onValues}><Binary {...icon} /></Button>}
      <MenuButton label="Bytes" entries={more}>
        {props => <Button variant="ghost" size="icon-sm" aria-label="More for these bytes" title="More for these bytes" {...props}><EllipsisVertical {...icon} /></Button>}
      </MenuButton>
    </div>
  );
});

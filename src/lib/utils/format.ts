import { address64 } from '../../../mcp/src/location';

export function formatAddress(addr: number | string | undefined | null, bits = 64): string {
  if (typeof addr === 'string' && !/^(?:0x[a-f0-9]+|\d+)$/i.test(addr)) return '—';
  if (addr == null || (typeof addr === 'number' && (!Number.isSafeInteger(addr) || addr < 0))) return '—';
  const value = BigInt(addr);
  if (value >= 0xffffffffffffffffn) return '—';
  return '0x' + value.toString(16).padStart(bits / 4, '0');
}

export function formatAddressShort(addr: number | string | undefined | null): string {
  return formatAddress(addr, 0);
}

export const counted = (count: number, one: string, many = one + 's') => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

export function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

export const formatPosition = ({ done, total }: { done: number; total: number }) => formatSize(done) + ' of ' + formatSize(total);

const isAddressKey = (key: string) => /addr|entry$|^fd$|^offset$|_va$/i.test(key);
const isSizeKey = (key: string) => /size|sz$|^block$/i.test(key);

export function formatField(key: string, value: unknown, bits = 64): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  // wide numbers arrive as decimal strings.
  if (isAddressKey(key) && (typeof value === 'number' || (typeof value === 'string' && address64(value)))) return formatAddress(value, bits);
  if (typeof value === 'number') {
    if (isSizeKey(key) && value > 0) return `${formatSize(value)} (${value})`;
    return value.toLocaleString('en');
  }
  if (Array.isArray(value)) {
    return value.every(item => typeof item !== 'object' || !item)
      ? value.map(item => formatField(key, item, bits)).join(', ')
      : `${value.length.toLocaleString('en')} items`;
  }
  if (value && typeof value === 'object') {
    const fields = Object.entries(value);
    // header checksums come as objects with only hex.
    if (fields.length === 1 && fields[0][0] === 'hex') return String(fields[0][1]);
    return fields.every(([, item]) => typeof item !== 'object' || !item)
      ? fields.map(([name, item]) => `${name}: ${formatField(name, item, bits)}`).join(', ')
      : `${Object.keys(value).length.toLocaleString('en')} fields`;
  }
  return String(value);
}

export function textBlocks(text: string, lines: number): string[] {
  const blocks: string[] = [];
  for (let start = 0, end = 0; start < text.length; start = end) {
    for (let line = 0; line < lines && end < text.length; line++) end = text.indexOf('\n', end) + 1 || text.length;
    blocks.push(text.slice(start, end));
  }
  return blocks;
}

export const isLibrary = (name: string) => /(^|\.)imp\./.test(name);

export { stripAnsi } from '../../../mcp/src/command';
export { plainText } from '../../../mcp/src/names';

// what the engine prints can hold bytes of the file. they may color a line, but not move the cursor, name a link or make the terminal answer.
// eslint-disable-next-line no-control-regex
const controls = /(\x1b\[[0-9;]*m)|(?:\x1b\[|\x9b)[0-9;?]*[ -/]?[@-~]|[\0-\x08\x0b-\x1f\x7f-\x9f]/g;
export const onlyColored = (text: string) => text.replace(controls, (_, color?: string) => color ?? '');

export function parseAddress(addr: string): number | null {
  const cleaned = addr.trim().toLowerCase();
  if (cleaned.startsWith('0x')) {
    const parsed = parseInt(cleaned, 16);
    return isNaN(parsed) ? null : parsed;
  }
  const parsed = parseInt(cleaned, 10);
  return isNaN(parsed) ? null : parsed;
}

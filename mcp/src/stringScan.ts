export const stringEncodings = ['guess', 'ascii', '8bit', 'utf8', 'utf16le', 'utf16be', 'utf32le', 'utf32be',
  'ibm037', 'ibm290', 'ebcdices', 'ebcdicuk', 'ebcdicus'] as const;
export const longestMinimum = 2047;
export const automaticScanBytes = 10 * 1024 * 1024;

export interface StringScan {
  minimum: number;
  encoding: string;
}
export const standardScan: StringScan = { minimum: 4, encoding: 'guess' };

type Run = (command: string) => string;
const names = { minimum: 'search.str.min_length', encoding: 'str.encoding' } as const;
const settings = ['minimum', 'encoding'] as const;

const command = (scan: StringScan, usual: StringScan) =>
  settings.filter(key => scan[key] !== usual[key]).map(key => 'e ' + names[key] + '=' + scan[key]).join(';');
export const scanCommand = (scan: StringScan) => command(scan, standardScan);

export function readScan(run: Run): StringScan {
  const [minimum, encoding] = run(settings.map(key => 'e ' + names[key]).join(';')).trim().split(/\s+/);
  return { minimum: Number(minimum), encoding };
}

export function setScan(run: Run, wanted: Partial<StringScan>): StringScan {
  const before = readScan(run);
  const next = { minimum: wanted.minimum ?? before.minimum, encoding: wanted.encoding ?? before.encoding };
  if (!Number.isInteger(next.minimum) || next.minimum < 1 || next.minimum > longestMinimum)
    throw new Error('Enter a shortest string from 1 to ' + longestMinimum + ' characters.');
  const change = command(next, before);
  if (!change) return before;
  run(change);
  // rizin reports success for a value it refused.
  if (command(readScan(run), next)) throw new Error('Rizin did not accept these string settings.');
  return before;
}

export function withScan<T>(run: Run, wanted: Partial<StringScan>, read: () => T): T {
  if (wanted.minimum === undefined && wanted.encoding === undefined) return read();
  const before = setScan(run, wanted);
  try {
    return read();
  } finally {
    setScan(run, before);
  }
}

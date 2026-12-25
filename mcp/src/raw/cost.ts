// how much of the code is read at once.
export const WINDOW = 256;

// bits that a word takes when each one is written down with what came before it.
class Words {
  private readonly counts = new Map<string, number>();
  private total: number;

  constructor(private readonly fresh: number, private readonly weight: number) {
    this.total = weight;
  }

  bits(word: string) {
    const count = this.counts.get(word) ?? 0;
    const bits = Math.log2(this.total / (count || this.weight)) + (count ? 0 : this.fresh);
    this.total++;
    this.counts.set(word, count + 1);
    return bits;
  }
}

export const isInstruction = (row: string) => !!row && !/^(invalid|unaligned|ill|\.byte|\.word|\?|unk|undefined|null)/.test(row);

// how many bits a byte takes when the instructions of all windows are written down one after the other.
// a real program says the same things again and again, bytes that are read the wrong way do not.
export function cost(windows: string[], places: number[]) {
  const operations = new Words(6, 6);
  const names = new Words(4, 4);
  const numbers = new Map<number, number>();
  let count = 0;
  let bits = 0;
  windows.forEach((text, w) => {
    const rows = text ? text.split('\n') : [];
    // an instruction that swallows everything behind it tells nothing.
    bits += Math.max(0, WINDOW - rows.length * 16) * 9;
    const width = WINDOW / rows.length;
    rows.forEach((row, i) => {
      if (!isInstruction(row)) {
        bits += width * 9;
        return;
      }
      const [operation, ...rest] = row.split(/\s+/);
      bits += operations.bits(operation);
      const here = places[w] + i * width;
      for (const word of rest.join(' ').match(/-?0x[0-9a-f]+|-?\b\d+\b|[a-z_$%.][\w.$%]*/gi) ?? []) {
        if (!/^-?\d/.test(word)) {
          bits += names.bits(word);
          continue;
        }
        const value = Math.abs(word.startsWith('-') ? Number(word.slice(1)) : Number(word));
        const length = (value: number) => 2 * Math.floor(Math.log2(value + 1)) + 2;
        // an address close by is as short as a small number.
        const fresh = Math.min(length(value), length(Math.abs(value - here)) + 1) + 1;
        const seen = numbers.get(value) ?? 0;
        bits += seen ? Math.min(fresh, 1 + Math.log2((count + 6) / seen)) : fresh;
        count++;
        numbers.set(value, seen + 1);
      }
    });
  });
  return bits / (WINDOW * windows.length);
}

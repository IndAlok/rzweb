import { address64, visibleSpans, type Address } from './location.js';
import { fileOffsetOf, type OpenFile } from './mappedPage.js';
import { parseNativeJson } from './nativeJson.js';

// which byte of the file an address shows, and where in memory a byte lies. maps are the rows of omlj, files those of olj.
// the section table is no help here: for packed programs it holds offsets of the unpacked bytes.
export function fileLinks(maps: unknown[], files: OpenFile[], fileSize: number, rawTarget = false) {
  const stretches = visibleSpans(maps).flatMap(({ map, start, end }) => {
    const at = fileOffsetOf({ map, rows: maps, at: start }, files, rawTarget);
    if (at === null) return [];
    const offset = Number(at);
    const size = Math.min(Number(end - start), fileSize - offset);
    return size > 0 ? [{ start, first: Number(start), offset, size }] : [];
  });
  const wide = stretches.filter(({ first, size }) => first + size > Number.MAX_SAFE_INTEGER);

  return {
    // long lists ask for each row, so plain numbers do what they can.
    offsetOf(address: Address) {
      const about = Number(address);
      if (typeof address === 'number') {
        const here = Number.isSafeInteger(address) && stretches.find(({ first, size }) => address >= first && address < first + size);
        if (here && !wide.includes(here)) return here.offset + address - here.first;
        if (!here && !wide.length) return null;
      } else if (Number.isNaN(about)) return null;
      const literal = address64(address);
      if (!literal) return null;
      // a number this large can be off by up to 2048.
      const here = stretches.find(({ start, first, size }) => {
        if (about < first - 4096 || about > first + size + 4096) return false;
        const at = BigInt(literal);
        return at >= start && at - start < size;
      });
      return here ? here.offset + Number(BigInt(literal) - here.start) : null;
    },
    addressesOf(byte: number) {
      return stretches.filter(({ offset, size }) => byte >= offset && byte < offset + size)
        .map(({ start, offset }) => '0x' + (start + BigInt(byte - offset)).toString(16));
    },
  };
}

export const readFileLinks = (run: (command: string) => string, fileSize: number, rawTarget: boolean) =>
  fileLinks(parseNativeJson(run('omlj')), parseNativeJson(run('olj')), fileSize, rawTarget);

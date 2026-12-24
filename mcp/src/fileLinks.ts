import { address64, visibleSpans, type Address } from './location.js';
import { fileOffsetOf } from './mappedPage.js';
import { parseNativeJson } from './nativeJson.js';

// which byte of the file an address shows, and where in memory a byte lies. maps are the rows of omlj, files those of olj.
// the section table is no help here: for packed programs it holds offsets of the unpacked bytes.
export function fileLinks(maps: unknown[], files: unknown[], fileSize: number, rawTarget = false) {
  // the first one is the opened file. the loader fills in addresses in a copy of it. the copy of a part has other offsets.
  const opened = files as { fd: number; uri: string; size: number }[];
  const copies = new Set(opened.filter(({ uri, size }) => size === opened[0].size && /^vfile:.*\/patched$/.test(uri)).map(({ fd }) => fd));
  const stretches = visibleSpans(maps).flatMap(({ map, start, end }) => {
    const at = fileOffsetOf({ map, rows: maps, at: start }, rawTarget || copies.has(map.fd));
    if (at === null) return [];
    const offset = Number(at);
    const size = Math.min(Number(end - start), fileSize - offset);
    return size > 0 ? [{ start, offset, size }] : [];
  });

  return {
    offsetOf(address: Address) {
      const literal = address64(address);
      if (!literal) return null;
      const at = BigInt(literal);
      const here = stretches.find(({ start, size }) => at >= start && at - start < size);
      return here ? here.offset + Number(at - here.start) : null;
    },
    addressesOf(byte: number) {
      return stretches.filter(({ offset, size }) => byte >= offset && byte < offset + size)
        .map(({ start, offset }) => '0x' + (start + BigInt(byte - offset)).toString(16));
    },
  };
}

export const readFileLinks = (run: (command: string) => string, fileSize: number, rawTarget: boolean) =>
  fileLinks(parseNativeJson(run('omlj')), parseNativeJson(run('olj')), fileSize, rawTarget);

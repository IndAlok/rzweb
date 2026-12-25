import type { ByteSource } from '../fileBytes.js';
import { ar } from './ar.js';
import { cab } from './cab.js';
import { headOf, type Format, type Tools } from './container.js';
import { cpio } from './cpio.js';
import { fat } from './fat.js';
import { hexText } from './hexText.js';
import { androidBoot, dfu, sparse, uf2, uimage, vendorBoot } from './images.js';
import { iso } from './iso.js';
import { bzip2, compress, gzip, lz4, lzma, xz, zlib, zstd } from './packed.js';
import { deb, rpm } from './packages.js';
import { sevenZip } from './sevenzip.js';
import { squashfs } from './squashfs.js';
import { tar } from './tar.js';
import { zip, zipBehind } from './zip.js';

// each holds one packed file and nothing else.
const packers = [gzip, bzip2, xz, zstd, lz4, compress, lzma, zlib];
// what a file is asked for, in this order. the ones that are easy to mistake come last.
export const formats: Format[] = [zip, sevenZip, cab, deb, ar, fat, rpm, cpio, squashfs, uimage, androidBoot, vendorBoot, sparse, uf2, iso, ...hexText, ...packers, tar, dfu];

export const isPacker = (format: Format) => packers.includes(format);

const unused: Tools = { hold: () => { throw new Error('unused'); }, unwrap: () => undefined };

export function formatOf(source: ByteSource, head = headOf(source)): Format | undefined {
  return formats.find((format) => {
    if (!format.matches(head, source)) return false;
    if (format !== lzma && format !== zlib) return true;
    // these two have next to no mark, so their beginning has to unpack.
    try {
      const container = format.open(source, unused);
      const { value } = container.open(container.members().next().value!).unpack().next();
      return !!value?.length;
    } catch {
      return false;
    }
  });
}

// a file that starts as something else, with an archive behind it.
export function formatBehind(source: ByteSource): Format | undefined {
  return zipBehind(source) ? zip : undefined;
}


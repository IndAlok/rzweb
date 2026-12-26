// A bounded preview. Rizin selects the actual loader when the project opens.
const hex = (value: number | bigint) => '0x' + value.toString(16);
function machine(value: number, names: Record<number, string>) {
  return names[value] ?? 'machine ' + hex(value);
}

const machoVariants: Record<string, string> = {
  '12:9': 'ARMv7',
  '12:11': 'ARMv7s',
  '12:12': 'ARMv7k',
  [0x1000007 + ':8']: 'x86-64h',
  [0x100000c + ':2']: 'ARM64e',
};

export function machoArch(type: number, subtype: number) {
  // the top byte of a subtype holds flags.
  return machoVariants[type + ':' + (subtype & 0xffffff)] ?? machine(type, {
    7: 'x86',
    0x1000007: 'x86-64',
    12: 'ARM',
    0x100000c: 'ARM64',
    18: 'PowerPC',
    0x1000012: 'PowerPC64',
  });
}

// the list of parts at the beginning of a universal mach-o file.
export function fatDirectory(view: DataView) {
  if (view.byteLength < 8) return undefined;
  const magic = view.getUint32(0);
  if (![0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(magic)) return undefined;
  const little = magic === 0xbebafeca || magic === 0xbfbafeca;
  const wide = view.getUint32(0, little) === 0xcafebabf;
  const count = view.getUint32(4, little);
  // java class files share the first four bytes, and none has a version below 45.
  if (!count || count > 4096 || magic === 0xcafebabe && count >= 45) return undefined;
  return { little, wide, count };
}

export function fileHeader(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  const size = view.byteLength;
  if (size < 4) return null;
  const magic = view.getUint32(0);
  if (magic === 0x7f454c46 && size >= 16) {
    const word = view.getUint8(4);
    const order = view.getUint8(5);
    if (![1, 2].includes(word) || ![1, 2].includes(order) || size < (word === 1 ? 52 : 64)) return null;
    const little = order === 1;
    const arch = machine(view.getUint16(18, little), {
      2: 'SPARC',
      3: 'x86',
      8: 'MIPS',
      20: 'PowerPC',
      21: 'PowerPC64',
      22: 'S390',
      40: 'ARM',
      43: 'SPARC V9',
      62: 'x86-64',
      183: 'AArch64',
      243: 'RISC-V',
      258: 'LoongArch',
    });
    const entry = word === 1 ? view.getUint32(24, little) : view.getBigUint64(24, little);
    return [
      'ELF',
      arch,
      word * 32 + '-bit',
      little ? 'little endian' : 'big endian',
      entry ? 'entry ' + hex(entry) : 'no entry',
    ];
  }

  if (view.getUint16(0) === 0x4d5a && size >= 64) {
    const pos = view.getUint32(60, true);
    if (pos < 64 || pos + 26 > size || view.getUint32(pos) !== 0x50450000) return null;
    const optional = pos + 24;
    const length = view.getUint16(pos + 20, true);
    const format = view.getUint16(optional, true);
    if (length < 32 || optional + length > size || ![0x10b, 0x20b].includes(format)) return null;
    const wide = format === 0x20b;
    const arch = machine(view.getUint16(pos + 4, true), {
      0x14c: 'x86',
      0x8664: 'x86-64',
      0x1c0: 'ARM',
      0x1c4: 'ARM Thumb-2',
      0xaa64: 'AArch64',
    });
    const base = wide ? view.getBigUint64(optional + 24, true) : BigInt(view.getUint32(optional + 28, true));
    const rva = view.getUint32(optional + 16, true);
    return [
      wide ? 'PE32+' : 'PE32',
      arch,
      'little endian',
      'preferred base ' + hex(base),
      rva ? 'entry RVA ' + hex(rva) : 'no entry',
    ];
  }

  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(magic)) {
    const little = magic === 0xcefaedfe || magic === 0xcffaedfe;
    const wide = view.getUint32(0, little) === 0xfeedfacf;
    if (size < (wide ? 32 : 28)) return null;
    const arch = machoArch(view.getUint32(4, little), view.getUint32(8, little));
    return ['Mach-O', arch, wide ? '64-bit' : '32-bit', little ? 'little endian' : 'big endian'];
  }
  if (magic === 0x0061736d && size >= 8 && view.getUint32(4, true) === 1) return ['WebAssembly', 'version 1'];
  return null;
}

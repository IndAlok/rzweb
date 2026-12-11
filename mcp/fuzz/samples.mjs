import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';

const text = value => new TextEncoder().encode(value);
export const formats = readdirSync(new URL('../test/formats/', import.meta.url)).map(name => new Uint8Array(readFileSync(new URL('../test/formats/' + name, import.meta.url))));

export function archives() {
  // loaded only here: node 20 reads no types, and kept inputs need no samples.
  const make = createRequire(import.meta.url)('../../src/lib/rizin/__tests__/helpers/containerSamples.ts');
  const program = new Uint8Array(readFileSync(new URL('../../samples/harbour.elf', import.meta.url)).subarray(0, 3000));
  const files = { 'bin/program': program, 'data/numbers.txt': text(Array.from({ length: 400 }, (_, i) => i).join('\n')), empty: new Uint8Array(), one: text('x'), 'gr\u00fc\u00df': text('gr\u00fc\u00dfe') };
  const parts = { kernel: program, ramdisk: files['data/numbers.txt'], dtb: files.one, second: files.one };
  const loads = [{ address: 0x08000000, data: program }, { address: 0x08010000, data: files['data/numbers.txt'] }];
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-fuzz-'));
  const tree = join(folder, 'tree');
  const found = [];
  try {
    for (const [name, data] of Object.entries(files)) {
      mkdirSync(join(tree, name, '..'), { recursive: true });
      writeFileSync(join(tree, name), data);
    }
    symlinkSync('../one', join(tree, 'bin/link'));
    writeFileSync(join(tree, 'holes'), 'begin');
    truncateSync(join(tree, 'holes'), 40000);
    chmodSync(join(tree, 'one'), 0o755);
    const run = (command, input) => {
      if (spawnSync(command.split(' ')[0], ['--help'], { stdio: 'ignore' }).error) return undefined;
      return new Uint8Array(execFileSync('bash', ['-c', 'set -e; ' + command], { cwd: tree, input, env: { ...process.env, OUT: folder }, stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 1 << 26 }));
    };
    const saved = (name, command) => {
      if (run(command)) found.push(new Uint8Array(readFileSync(join(folder, name))));
    };
    const tar = run('tar -cf - .');
    found.push(tar);
    for (const kind of ['v7', 'ustar', 'pax', 'gnu']) found.push(run(`tar --format=${kind} -c${kind === 'v7' || kind === 'ustar' ? '' : 'S'}f - ${kind === 'v7' ? 'one bin' : '.'}`));
    for (const kind of ['odc', 'newc', 'crc', 'bin']) found.push(run(`cpio -o -H ${kind} <<< $'bin/program\none\nbin/link\nholes'`));
    for (const packer of ['gzip -c', 'xz -c', 'xz -c --check=crc32 --block-size=1000', 'xz -c --x86 --lzma2', 'xz -c --delta=dist=4 --lzma2', 'lzma -c', 'bzip2 -c', 'zstd -c', 'zstd -c -19 --no-check', 'zstd -c --ultra -22'])
      found.push(run(packer, tar), run(packer, files['data/numbers.txt']));
    found.push(zlib.deflateSync(tar), make.lz4Frame(tar), make.lz4Frame(tar, { linked: false, sums: false }), make.lz4Frame(tar, { legacy: true }), make.lzw(tar));
    saved('a.zip', 'zip -qry $OUT/a.zip .');
    saved('b.zip', 'zip -qr0 $OUT/b.zip .');
    saved('c.zip', 'zip -qrZ bzip2 $OUT/c.zip .');
    for (const [i, method] of ['lzma', 'lzma2', 'ppmd', 'bzip2', 'deflate', 'deflate64', 'copy'].entries()) saved(`${i}.7z`, `7z a -m0=${method} $OUT/${i}.7z .`);
    for (const method of ['lzma', 'xz', 'deflate64']) saved(`${method}.zip`, `7z a -tzip -mm=${method} $OUT/${method}.zip .`);
    saved('plain.7z', '7z a -mhc=off -mf=bcj2 $OUT/plain.7z bin');
    saved('a.a', 'ar rcs $OUT/a.a one bin/program data/numbers.txt');
    saved('thin.a', 'ar rcsT $OUT/thin.a one bin/program');
    saved('a.deb', 'dpkg-deb --version; mkdir -p DEBIAN; printf "Package: a\\nVersion: 1\\nArchitecture: all\\nMaintainer: a\\nDescription: a\\n" > DEBIAN/control; dpkg-deb -b . $OUT/a.deb; rm -r DEBIAN');
    found.push(...['none', 'mszip', 'lzx'].map(kind => make.cabinet(files, kind)), make.cabinet(files, 'mszip', { reserved: 8, continued: true }));
    const deflated = data => new Uint8Array(zlib.deflateSync(data));
    found.push(make.squashfs(files, 1, deflated, { blockSize: 1 << 12, links: { 'bin/link': '../one' }, empty: ['hollow'] }));
    const cpio = run('cpio -o -H newc <<< $\'bin/program\none\'');
    if (cpio) found.push(make.rpm({ 'bin/program': program, one: files.one }, cpio));
    found.push(make.rpm(files, new Uint8Array(), { bare: true }));
    found.push(make.disc(files), make.disc(files, { unix: false }), make.disc(files, { joliet: false, starter: program, links: { 'bin/link': '../one' } }));
    found.push(make.uimage(program), make.uimage([program, files.one]), make.uimage(new Uint8Array(zlib.gzipSync(program)), { packer: 1 }));
    for (const version of [0, 1, 2, 3, 4]) found.push(make.androidBoot(version, parts));
    found.push(make.vendorBoot(parts), make.sparseImage(new Uint8Array(20000).fill(7, 5000, 9000)), make.uf2(loads), make.dfu(program), make.dfuse([{ name: 'flash', parts: loads }]));
    const hex = [':10010000214601360121470136007EFE09D2190140', ':00000001FF', ''].join('\r\n');
    found.push(text(hex), text(':020000040800F2\n:0400000001020304F2\n:00000001FF\n'), text('S00600004844521B\nS1137AF00A0A0D0000000000000000000000000061\nS5030001FB\nS9030000FC\n'), text('@F000\n31 40 00 03 B2 40 80 5A 20 01 D2 D3 22 00 D2 E3\nq\n'));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return found.filter(data => data?.length);
}

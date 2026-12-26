// a pretend symbol server on loopback. the first part of an address says how it behaves, the rest is asked like at a real one.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// a cabinet with one file that is not compressed.
export function cabinet(name, data) {
  const blocks = Array.from({ length: Math.ceil(data.length / 32768) }, (_, i) => data.subarray(i * 32768, (i + 1) * 32768));
  const file = Buffer.concat([Buffer.alloc(16), Buffer.from(name + '\0')]);
  const start = 44 + file.length;
  const head = Buffer.alloc(44);
  head.write('MSCF');
  head.writeUInt32LE(start + data.length + 8 * blocks.length, 8);
  head.writeUInt32LE(44, 16);
  head.writeUInt16LE(0x103, 24);
  head.writeUInt16LE(1, 26);
  head.writeUInt16LE(1, 28);
  head.writeUInt32LE(start, 36);
  head.writeUInt16LE(blocks.length, 40);
  file.writeUInt32LE(data.length, 0);
  return Buffer.concat([head, file, ...blocks.flatMap(block => {
    const about = Buffer.alloc(8);
    about.writeUInt16LE(block.length, 4);
    about.writeUInt16LE(block.length, 6);
    return [about, block];
  })]);
}

export async function startSymbolServer(folder) {
  const read = name => readFile(join(folder, name));
  const [elf, pdb, other] = await Promise.all(['shapes.debug', 'point.pdb', 'other.debug'].map(read));
  const asked = [];
  const server = createServer(async ({ url, method, headers }, response) => {
    const [, how, ...rest] = url.split('/');
    if (how === 'asked') return response.writeHead(200, { 'access-control-allow-origin': '*' }).end(JSON.stringify(asked));
    asked.push({ method, address: url, referer: headers.referer, cookie: headers.cookie });
    const wanted = rest[0] === 'buildid' ? elf : pdb;
    const data = how === 'wrong' ? wanted === elf ? other : elf : how === 'packed' ? cabinet('point.pdb', pdb) : wanted;
    const open = how === 'closed' ? {} : { 'access-control-allow-origin': '*' };
    if (how === 'silent') return;
    if (how === 'moved') return response.writeHead(302, { ...open, location: url.replace('moved', 'found') }).end();
    if (how === 'circle') return response.writeHead(302, { ...open, location: url }).end();
    if (how === 'broken') return response.writeHead(503, open).end();
    if (how === 'missing' || how === 'packed' && !url.endsWith('_')) return response.writeHead(404, open).end('not found');
    response.writeHead(200, { ...open, ...how !== 'unsized' && { 'content-length': how === 'large' ? 2 ** 28 : data.length } });
    if (how === 'large') return response.write(Buffer.alloc(1000));
    if (how === 'cut') return response.write(data.subarray(0, data.length >> 1), () => setTimeout(() => response.destroy(), 50));
    if (how !== 'slow') return response.end(data);
    const step = Math.ceil(data.length / 20);
    for (let at = 0; at < data.length && !response.destroyed; at += step) {
      response.write(data.subarray(at, at + step));
      await new Promise(done => setTimeout(done, 200));
    }
    response.end();
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const close = () => new Promise(done => { server.close(done); server.closeAllConnections(); });
  return { url: `http://127.0.0.1:${server.address().port}`, asked, close };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log((await startSymbolServer(process.argv[2])).url);

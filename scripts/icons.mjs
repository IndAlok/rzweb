// draws the mark, the bits of "rz" from the highest nibble down, as the icons that need pixels.
// usage: node scripts/icons.mjs
import { writeFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';

const bits = [...Buffer.from('rz')].flatMap(byte => [byte >> 4, byte & 15]).map(row => [3, 2, 1, 0].map(bit => row >> bit & 1));
const ground = [0x14, 0x16, 0x13];
const ink = [0xe6, 0xe8, 0xe3];

function png(size, margin) {
  const cell = Math.floor((size - 2 * margin) / 4);
  const start = Math.floor((size - cell * 4) / 2);
  const gap = Math.max(1, Math.round(cell * 0.12));
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [column, row] = [x, y].map(at => Math.floor((at - start) / cell));
    const inside = [x, y].every(at => (at - start) % cell < cell - gap);
    rows.set(inside && bits[row]?.[column] ? ink : ground, y * (size * 3 + 1) + 1 + x * 3);
  }
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [length, check] = [data.length, crc32(body)].map(value => {
      const word = Buffer.alloc(4);
      word.writeUInt32BE(value);
      return word;
    });
    return Buffer.concat([length, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const cells = bits.flatMap((row, y) => row.flatMap((bit, x) => bit ? [`M${x * 4 + 1} ${y * 4 + 1}h3v3h-3z`] : [])).join('');
await writeFile('public/mark.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 17 17"><style>path{fill:#191b18}@media(prefers-color-scheme:dark){path{fill:#e6e8e3}}</style><path d="${cells}"/></svg>\n`);
// the outer fifth of a maskable icon can be cut away.
for (const [size, share] of [[180, 0.18], [192, 0.22], [512, 0.22]]) await writeFile(`public/icon-${size}.png`, png(size, Math.round(size * share)));

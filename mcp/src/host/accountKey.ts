import { constants, start } from '../sha256.js';

// the key is the account. 256 random bits and 24 that tell a mistyped key from a new one. the page makes keys with this too.
const letters = 'abcdefghijklmnopqrstuvwxyz234567';
const prefix = 'rzw_';

const label = new TextEncoder().encode('rzweb key');

// sha-256 of the label and the secret, which fit into one block. the pages allow no webassembly, so Sha256 does not run there.
function check(secret: Uint8Array) {
  const block = new DataView(new ArrayBuffer(64));
  const bytes = new Uint8Array(block.buffer);
  bytes.set(label);
  bytes.set(secret, label.length);
  bytes[label.length + secret.length] = 0x80;
  block.setUint32(60, (label.length + secret.length) * 8);
  const words = Array.from({ length: 16 }, (_, i) => block.getInt32(i * 4));
  const turned = (word: number, by: number) => word >>> by | word << 32 - by;
  let [a, b, c, d, e, f, g, h] = start;
  for (let i = 0; i < 64; i++) {
    if (i >= 16) {
      const [x, y] = [words[i - 15], words[i - 2]];
      words[i] = words[i - 16] + words[i - 7] + (turned(x, 7) ^ turned(x, 18) ^ x >>> 3) + (turned(y, 17) ^ turned(y, 19) ^ y >>> 10) | 0;
    }
    const one = h + (turned(e, 6) ^ turned(e, 11) ^ turned(e, 25)) + (g ^ e & (f ^ g)) + constants[i] + words[i] | 0;
    const two = (turned(a, 2) ^ turned(a, 13) ^ turned(a, 22)) + (a & b | c & (a | b)) | 0;
    [a, b, c, d, e, f, g, h] = [one + two | 0, a, b, c, d + one | 0, e, f, g];
  }
  const first = start[0] + a;
  return Uint8Array.of(first >>> 24, first >>> 16, first >>> 8);
}

export function keyText(secret: Uint8Array): string {
  let text = prefix;
  let bits = 0;
  let waiting = 0;
  for (const byte of [...secret, ...check(secret)]) {
    bits = (bits << 8 | byte) & 0xfff;
    for (waiting += 8; waiting >= 5; waiting -= 5) text += letters[bits >> (waiting - 5) & 31];
  }
  return text;
}

export const newKey = () => keyText(crypto.getRandomValues(new Uint8Array(32)));

// the 32 secret bytes of a key, or null for anything else.
export function readKey(text: string): Uint8Array | null {
  if (!/^rzw_[a-z2-7]{56}$/.test(text)) return null;
  const bytes = [];
  let bits = 0;
  let waiting = 0;
  for (const letter of text.slice(prefix.length)) {
    bits = (bits << 5 | letters.indexOf(letter)) & 0xfff;
    waiting += 5;
    if (waiting >= 8) bytes.push(bits >> (waiting -= 8) & 255);
  }
  const secret = Uint8Array.from(bytes.slice(0, 32));
  return keyText(secret) === text ? secret : null;
}

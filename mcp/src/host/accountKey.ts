import { Sha256 } from '../sha256.js';

// the key is the account. 256 random bits and 24 that tell a mistyped key from a new one. the page makes keys with this too.
const letters = 'abcdefghijklmnopqrstuvwxyz234567';
const prefix = 'rzw_';

function check(secret: Uint8Array) {
  const digest = new Sha256().update(new TextEncoder().encode('rzweb key')).update(secret).digest();
  return Uint8Array.from([0, 2, 4], at => parseInt(digest.slice(at, at + 2), 16));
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

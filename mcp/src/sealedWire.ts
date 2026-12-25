// a wire over a relay between two computers. both ends know the secret of the link, the relay only sees sealed bytes.
import { messageLimit, type Wire } from './tabLink.js';

export type Side = 'tab' | 'server';

// closing codes of the relay.
export const relayEnds: Record<number, string> = {
  4001: 'The other side has left.',
  4002: 'Nobody waits behind this link any more. Get a new one from the AI client.',
  4003: 'Another tab uses this link already.',
  4004: 'The link was not used for too long.',
  4005: 'The relay does not take that much at once.',
};

const greeting = 0, piece = 1;
const nonceSize = 16;
// a relay may refuse messages above 1 mib.
const pieceSize = 512 * 1024;
const alive = 30_000;
const other: Record<Side, Side> = { tab: 'server', server: 'tab' };

export const randomText = (bytes: number) => toText(crypto.getRandomValues(new Uint8Array(bytes)));
const toText = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const toBytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), letter => letter.charCodeAt(0));

function joined(...parts: Uint8Array[]) {
  const all = new Uint8Array(parts.reduce((size, { length }) => size + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

// one key for each direction and connection, so a counter is enough as the iv, and nothing can be sent twice or in another order.
async function keyFor(secret: string, salt: Uint8Array<ArrayBuffer>, from: Side, use: KeyUsage) {
  const base = await crypto.subtle.importKey('raw', toBytes(secret), 'HKDF', false, ['deriveKey']);
  const info = new TextEncoder().encode('rzweb link 1 from ' + from);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

function ivOf(count: number) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, count);
  return iv;
}

// ready once both ends have greeted each other. a wrong secret shows with the first message.
export function sealedWire(socket: WebSocket, secret: string, side: Side): Promise<Wire> {
  socket.binaryType = 'arraybuffer';
  return new Promise((resolve, reject) => {
    const mine = crypto.getRandomValues(new Uint8Array(nonceSize));
    let keys: { seal: CryptoKey; open: CryptoKey } | undefined;
    let sent = 0, read = 0, over = false;
    let parts: Uint8Array[] = [], held = 0;
    let sending = Promise.resolve(), reading = Promise.resolve();

    const finish = (reason: string) => {
      if (over) return;
      over = true;
      clearInterval(timer);
      socket.close();
      if (keys) wire.onclose(reason);
      else reject(new Error(reason));
    };
    const timer = setInterval(() => { if (socket.readyState === 1) socket.send('ping'); }, alive);
    const greet = () => socket.send(joined(Uint8Array.of(greeting), mine));

    const wire: Wire = {
      send(text) {
        if (over) return;
        const data = new TextEncoder().encode(text);
        sending = sending.then(async () => {
          for (let at = 0; at === 0 || at < data.length; at += pieceSize) {
            const head = Uint8Array.of(piece, at + pieceSize >= data.length ? 1 : 0);
            const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivOf(sent++), additionalData: head }, keys!.seal, data.subarray(at, at + pieceSize));
            if (socket.readyState !== 1) return;
            socket.send(joined(head, new Uint8Array(sealed)));
          }
        }).catch(error => finish('A message could not be sealed: ' + String(error)));
      },
      close() {
        if (over) return;
        over = true;
        clearInterval(timer);
        void sending.then(() => socket.close());
      },
      onmessage: () => {}, onclose: () => {},
    };

    const take = async (frame: Uint8Array<ArrayBuffer>) => {
      if (over) return;
      if (!keys) {
        if (frame[0] !== greeting || frame.length !== nonceSize + 1) return finish('The other side is no RzWeb.');
        const theirs = frame.slice(1);
        const salt = side === 'tab' ? joined(mine, theirs) : joined(theirs, mine);
        keys = { seal: await keyFor(secret, salt, side, 'encrypt'), open: await keyFor(secret, salt, other[side], 'decrypt') };
        if (side === 'server') greet();
        return resolve(wire);
      }
      if (frame[0] !== piece) return finish('The other side sent something unexpected.');
      const head = frame.slice(0, 2);
      let plain: Uint8Array;
      try {
        plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivOf(read++), additionalData: head }, keys.open, frame.slice(2)));
      } catch {
        return finish('The two ends do not have the same link, or a message was changed on its way.');
      }
      if (over) return;
      if ((held += plain.length) > messageLimit) return finish('The other side sent more than a message may hold.');
      parts.push(plain);
      if (!head[1]) return;
      const text = new TextDecoder().decode(joined(...parts));
      parts = [];
      held = 0;
      wire.onmessage(text);
    };

    socket.addEventListener('message', ({ data }) => {
      if (typeof data === 'string') return;
      reading = reading.then(() => take(new Uint8Array(data as ArrayBuffer))).catch(error => finish(String(error)));
    });
    // what has arrived before the end is still read.
    socket.addEventListener('close', ({ code }) => { void reading.then(() => finish(relayEnds[code] ?? 'The connection to the relay has ended.')); });
    socket.addEventListener('error', () => { void reading.then(() => finish('The relay cannot be reached.')); });
    if (side === 'tab') {
      if (socket.readyState === 1) greet();
      else socket.addEventListener('open', greet, { once: true });
    }
  });
}

import { randomText, sealedWire } from './sealedWire.js';
import { linkTo, type Wire } from './tabLink.js';
import type { Door } from './tabServer.js';

export async function openRelay(page: string, relay: string, attach: (wire: Wire) => void): Promise<Door> {
  if (typeof WebSocket === 'undefined') throw new Error('--relay needs Node 22 or newer.');
  let current: { link: string; socket: WebSocket } | null = null;

  const connect = () => new Promise<string>((resolve, reject) => {
    const pair = randomText(16), secret = randomText(32);
    const socket = new WebSocket(`${relay}/${pair}/server`);
    const mine = { link: linkTo(page, { way: 'far', pair, secret }), socket };
    current = mine;
    const forget = () => { if (current === mine) current = null; };
    socket.addEventListener('open', () => resolve(mine.link), { once: true });
    socket.addEventListener('close', () => { forget(); reject(new Error(`The relay at ${relay} cannot be reached.`)); }, { once: true });
    // the socket's close event can come seconds late.
    const take = (wire: Wire) => {
      attach(wire);
      const { close, onclose } = wire;
      wire.close = () => { forget(); close(); };
      wire.onclose = reason => { forget(); onclose(reason); };
    };
    sealedWire(socket, secret, 'server').then(take, error => { forget(); console.error(error instanceof Error ? error.message : String(error)); });
  });
  let connecting: Promise<string> | null = null;
  return {
    link: async () => current && !connecting ? current.link : connecting ??= connect().finally(() => { connecting = null; }),
    close: async () => { current?.socket.close(); },
  };
}

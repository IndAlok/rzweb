// lets a tab on another computer in, over a relay that passes sealed messages along.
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
    // whoever comes next needs a new link, however this one ended.
    const forget = () => { if (current === mine) current = null; };
    socket.addEventListener('open', () => resolve(mine.link), { once: true });
    socket.addEventListener('close', () => { forget(); reject(new Error(`The relay at ${relay} cannot be reached.`)); }, { once: true });
    sealedWire(socket, secret, 'server').then(attach, error => { forget(); console.error(error instanceof Error ? error.message : String(error)); });
  });
  let connecting: Promise<string> | null = null;
  return {
    link: async () => current && !connecting ? current.link : connecting ??= connect().finally(() => { connecting = null; }),
    close: async () => { current?.socket.close(); },
  };
}

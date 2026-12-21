// passes sealed messages between a tab and an ai client's server, knowing only their random name.
// mcp/src/sealedWire.ts reads the closing codes.
export const ends = { left: 4001, nobody: 4002, taken: 4003, idle: 4004, tooMuch: 4005 };

export const limits = {
  message: 1024 * 1024,
  messages: 2000,
  bytes: 256 * 1024 * 1024,
  idle: 70 * 60_000,
};

const path = /^\/([\w-]{22})\/(tab|server)$/;
const other = { tab: 'server', server: 'tab' };

export default {
  async fetch(request, env) {
    const [, pair] = path.exec(new URL(request.url).pathname) ?? [];
    if (!pair) return new Response('not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websockets only', { status: 426 });
    // a browser always sends its origin, an ai client's server has none.
    const origin = request.headers.get('Origin');
    if (origin && !env.PAGES.split(' ').includes(origin)) return new Response('forbidden', { status: 403 });
    return env.PAIRS.get(env.PAIRS.idFromName(pair)).fetch(request);
  },
};

// one per link. only the time of its next idle check is stored.
export class Pair {
  constructor(state) {
    this.state = state;
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    const [, , side] = path.exec(new URL(request.url).pathname);
    const { 0: client, 1: socket } = new WebSocketPair();
    const [refused, reason] = this.state.getWebSockets(side).length ? [ends.taken, 'taken']
      : side === 'tab' && !this.state.getWebSockets('server').length ? [ends.nobody, 'nobody waits'] : [];
    if (refused) {
      // a page cannot read a refused request's status, only a closed socket's code.
      socket.accept();
      socket.close(refused, reason);
    } else {
      this.state.acceptWebSocket(socket, [side]);
      const now = Date.now();
      socket.serializeAttachment({ last: now, since: now, messages: 0, bytes: 0 });
      await this.state.storage.setAlarm(now + limits.idle);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    const size = typeof message === 'string' ? message.length : message.byteLength;
    const now = Date.now();
    let { since, messages, bytes } = socket.deserializeAttachment();
    if (now - since >= 60_000) [since, messages, bytes] = [now, 0, 0];
    messages++;
    bytes += size;
    if (size > limits.message || messages > limits.messages || bytes > limits.bytes) return this.end(ends.tooMuch, 'too much');
    socket.serializeAttachment({ last: now, since, messages, bytes });
    const [side] = this.state.getTags(socket);
    const [partner] = this.state.getWebSockets(other[side]);
    partner?.send(message);
  }

  webSocketClose(socket) {
    return this.end(ends.left, 'left', socket);
  }

  webSocketError(socket) {
    return this.end(ends.left, 'left', socket);
  }

  async alarm() {
    const last = Math.max(0, ...this.state.getWebSockets().map(socket => socket.deserializeAttachment().last));
    if (Date.now() - last >= limits.idle) return this.end(ends.idle, 'idle');
    await this.state.storage.setAlarm(last + limits.idle);
  }

  async end(code, reason, gone) {
    for (const socket of this.state.getWebSockets()) if (socket !== gone) socket.close(code, reason);
    await this.state.storage.deleteAll();
    await this.state.storage.deleteAlarm();
  }
}

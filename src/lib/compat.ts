import { Sha256 } from '../../mcp/src/sha256';

// what the app and its packages call and the oldest browsers lack. page and workers load it before everything else.
function add(owner: object, name: string, value: unknown) {
  if (!(name in owner)) Object.defineProperty(owner, name, { value, configurable: true, writable: true });
}

add(Object, 'hasOwn', (object: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(object, key));

// the graph packages copy arrays and plain objects with it.
add(globalThis, 'structuredClone', function copy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copy);
  return value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])) : value;
});

add(Crypto.prototype, 'randomUUID', function (this: Crypto) {
  const bytes = this.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 0x0f | 0x40;
  bytes[8] = bytes[8] & 0x3f | 0x80;
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
});

// a page without https has no web crypto. what the app needs of it is one hash.
add(Crypto.prototype, 'subtle', {
  // imported above, the workers of old browsers have no import().
  async digest(_: 'SHA-256', data: Uint8Array | ArrayBuffer) {
    const hash = new Sha256().update(data instanceof ArrayBuffer ? new Uint8Array(data) : data).digest();
    return Uint8Array.from(hash.match(/../g)!, pair => parseInt(pair, 16)).buffer;
  },
});

add(DataView.prototype, 'getBigUint64', function (this: DataView, offset: number, little?: boolean) {
  const [low, high] = [this.getUint32(offset + (little ? 0 : 4), little), this.getUint32(offset + (little ? 4 : 0), little)];
  return BigInt(high) << 32n | BigInt(low);
});
add(DataView.prototype, 'getBigInt64', function (this: DataView, offset: number, little?: boolean) {
  return BigInt.asIntN(64, this.getBigUint64(offset, little));
});
add(DataView.prototype, 'setBigUint64', function (this: DataView, offset: number, value: bigint, little?: boolean) {
  const [low, high] = [value, value >> 32n].map(half => Number(BigInt.asUintN(32, half)));
  // the end first: where it does not fit nothing is written.
  this.setUint32(offset + 4, little ? high : low, little);
  this.setUint32(offset, little ? low : high, little);
});

if (!('reason' in AbortSignal.prototype)) {
  const reasons = new WeakMap<AbortSignal, unknown>();
  const { abort } = AbortController.prototype;
  AbortController.prototype.abort = function (reason: unknown = new DOMException('The operation was aborted.', 'AbortError')) {
    if (!reasons.has(this.signal)) reasons.set(this.signal, reason);
    abort.call(this);
  };
  Object.defineProperty(AbortSignal.prototype, 'reason', { configurable: true, get() { return reasons.get(this); } });
}
add(AbortSignal.prototype, 'throwIfAborted', function (this: AbortSignal) { if (this.aborted) throw this.reason; });

// idb asks the cursor for its request to wait for the next row. without it a loop ends after the first one.
if (typeof IDBCursor !== 'undefined' && !('request' in IDBCursor.prototype)) {
  const requests = new WeakMap<IDBCursor, IDBRequest>();
  for (const { prototype } of [IDBObjectStore, IDBIndex]) for (const name of ['openCursor', 'openKeyCursor'] as const) {
    const open = prototype[name] as (...args: unknown[]) => IDBRequest<IDBCursor | null>;
    Object.defineProperty(prototype, name, {
      configurable: true, writable: true,
      value(...args: unknown[]) {
        const request = open.apply(this, args);
        request.addEventListener('success', () => { if (request.result) requests.set(request.result, request); });
        return request;
      },
    });
  }
  Object.defineProperty(IDBCursor.prototype, 'request', { configurable: true, get() { return requests.get(this); } });
}

export {};

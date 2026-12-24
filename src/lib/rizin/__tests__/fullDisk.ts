import { onTestFinished, vi } from 'vitest';

// a browser without room, the way firefox does it: a write is refused, even one that only removes, and that ends its transaction.
// the next one of the same connection may remove rows, but not write any. the room of removed rows is free when it ends.
// if the page itself ends the refused one, the browser forgets the refusal.
export function fillDisk() {
  const disk = { full: true, removed: false };
  const refused = new WeakSet<IDBDatabase>();
  const removing = new WeakSet<IDBTransaction>();
  const { transaction } = IDBDatabase.prototype;
  const begin = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const tx = transaction.apply(this, args);
    if (args[1] === 'readwrite' && refused.delete(this)) {
      removing.add(tx);
      tx.addEventListener('complete', () => { if (disk.removed) disk.full = disk.removed = false; });
    }
    tx.addEventListener('abort', () => { if (tx.error?.name === 'QuotaExceededError') refused.add(this); });
    return tx;
  });
  onTestFinished(() => begin.mockRestore());
  for (const method of ['add', 'put', 'delete', 'clear'] as const) {
    const run = IDBObjectStore.prototype[method] as (...args: unknown[]) => never;
    const spy = vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      if (removing.has(this.transaction)) {
        if (method === 'add' || method === 'put') throw new DOMException('Only removals.', 'InvalidStateError');
        disk.removed = true;
      } else if (disk.full) {
        const { transaction } = this as unknown as { transaction: { _execRequestAsync(request: object): never } };
        return transaction._execRequestAsync({ source: this, operation() { throw new DOMException('Full', 'QuotaExceededError'); } });
      }
      return run.apply(this, args);
    });
    onTestFinished(() => spy.mockRestore());
  }
  return disk;
}

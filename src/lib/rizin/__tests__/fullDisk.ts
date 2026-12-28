import { onTestFinished, vi } from 'vitest';

// firefox without room: a refused write, even a delete, ends its transaction. the next one may delete but not write,
// and room is freed when it ends. if the page aborts the refused one itself, the refusal is forgotten.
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

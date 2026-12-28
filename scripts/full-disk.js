// starts the engine that its address or the script before it names, with a disk that can be full. served as /suite/full-disk.js.
/* global importScripts */
{
  const { put, add } = IDBObjectStore.prototype;
  let full = false;
  self.addEventListener('message', event => {
    if (typeof event.data?.diskFull !== 'boolean') return;
    event.stopImmediatePropagation();
    full = event.data.diskFull;
  });
  const refuse = write => function (...args) {
    if (full) throw new DOMException('Full', 'QuotaExceededError');
    return write.apply(this, args);
  };
  Object.assign(IDBObjectStore.prototype, { put: refuse(put), add: refuse(add) });
}
importScripts(self.engine ?? decodeURIComponent(location.search.slice(1)));

// node scripts/restricted-place.mjs <dist> <folder> <part,…> refuses: projects (indexeddb), room (full disk),
// settings (local storage), clipboard, webgl, offline (service workers), windows (popups).
import { alteredBuild } from './altered-build.mjs';

const [from, to, parts] = process.argv.slice(2);

function refuse(parts) {
  const deny = (name, message) => () => { throw new DOMException(message, name); };
  const change = (object, name, value) => Object.defineProperty(object, name, { configurable: true, ...value });
  // chromium answers later than others, with another error.
  if (parts.includes('projects')) IDBFactory.prototype.open = !/Chrome\//.test(navigator.userAgent) ? deny('SecurityError', 'The operation is insecure.')
    : () => Object.create(IDBOpenDBRequest.prototype, {
      error: { value: new DOMException('The user denied permission to access the database.', 'UnknownError') },
      addEventListener: { value: (type, listener) => { if (type === 'error') setTimeout(listener); } },
      removeEventListener: { value: () => undefined },
    });
  if (parts.includes('room')) {
    for (const name of ['put', 'add']) IDBObjectStore.prototype[name] = deny('QuotaExceededError', 'The quota has been exceeded.');
    if (globalThis.Storage) Storage.prototype.setItem = deny('QuotaExceededError', 'The quota has been exceeded.');
  }
  if (!globalThis.document) return;
  if (parts.includes('settings')) {
    for (const name of ['localStorage', 'sessionStorage']) change(window, name, { get: deny('SecurityError', 'Access is denied for this document.') });
  }
  if (parts.includes('clipboard')) change(Navigator.prototype, 'clipboard', { value: undefined });
  if (parts.includes('offline')) delete Navigator.prototype.serviceWorker;
  if (parts.includes('windows')) window.open = () => null;
  if (parts.includes('webgl')) {
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (kind, ...options) { return /webgl/.test(kind) ? null : getContext.call(this, kind, ...options); };
  }
}

await alteredBuild(from, to, `(${refuse})(${JSON.stringify(parts.split(','))});\n`);

// node scripts/restricted-place.mjs <dist> <folder> <part,part…> copies an offline build into a place where these parts are refused:
// projects (indexeddb), room (a full disk), settings (local storage), clipboard, webgl, offline (service workers), windows (popups).
import { alteredBuild } from './altered-build.mjs';

const [from, to, parts] = process.argv.slice(2);

// runs in the browser, before anything else.
function refuse(parts) {
  const deny = (name, message) => () => { throw new DOMException(message, name); };
  const change = (object, name, value) => Object.defineProperty(object, name, { configurable: true, ...value });
  if (parts.includes('projects')) IDBFactory.prototype.open = deny('SecurityError', 'The operation is insecure.');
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

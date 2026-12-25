// the engine needs webassembly with sign extension. plaintext keeps the parser from everything below.
(function (wasm) {
  var old = !''.replaceAll || (wasm && !wasm.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 8, 1, 6, 0, 65, 0, 192, 26, 11])));
  if (wasm && !old) return;
  // every browser on ios has the engine of the system.
  var ios = /Mac OS X/.test(navigator.userAgent) && 'ontouchend' in document;
  document.write('<p style="font: 18px/1.5 sans-serif; max-width: 34em; margin: 15vh auto; padding: 0 1em">' + (old
    ? 'This browser is too old for RzWeb: ' + (ios ? 'update this device to iOS 14.5 or newer.' : 'open it in Chrome 87, Firefox 78, Safari 14.1 or a newer version of them.')
    : 'RzWeb needs WebAssembly, which is turned off in this browser: allow it for this site, for example outside of Lockdown Mode, or use another browser.') + '</p><plaintext hidden>');
}(typeof WebAssembly === 'object' && WebAssembly));
// the line for it goes away when the app starts.
window.addEventListener('error', function (event) {
  var line = document.getElementById('stopped');
  if (!line || (event.target !== window && event.target.type !== 'module')) return;
  line.textContent = event.message
    ? 'RzWeb could not start. Reload the page, or open it in Chrome 87, Firefox 78, Safari 14.1 or a newer version of them. The browser says: ' + event.message
    : 'RzWeb could not start, because a part of it did not load. Reload the page.';
}, true);

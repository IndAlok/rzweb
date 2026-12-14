import { composes, isMac } from './shortcuts';

// browser keys handled before anything in the page hears them.
export function watchKeys(page: EventTarget = window, mac = isMac) {
  page.addEventListener('keydown', given => {
    const event = given as KeyboardEvent;
    const target = event.target as Element;
    // escape during composition only drops the composed text.
    if (event.key === 'Escape' && composes(event) && !target.closest?.('.xterm, .cm-editor')) event.stopImmediatePropagation();
    // macs have no context menu key, and their browsers ignore shift+f10.
    if (mac && event.key === 'F10' && event.shiftKey && !target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))) event.preventDefault();
    // macos 15 opens the menu on ctrl+enter. the page uses cmd+enter.
    if (mac && event.key === 'Enter' && event.ctrlKey && !target.closest?.('input, textarea, .xterm, .cm-editor')) event.stopImmediatePropagation();
  }, true);
}

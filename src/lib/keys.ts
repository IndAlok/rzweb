import { composes, isMac } from './shortcuts';

// keys that a browser leaves to the page, before anything in the page hears of them.
export function watchKeys(page: EventTarget = window, mac = isMac) {
  page.addEventListener('keydown', given => {
    const event = given as KeyboardEvent;
    const target = event.target as Element;
    // it drops the text that is being composed, and closes nothing.
    if (event.key === 'Escape' && composes(event) && !target.closest?.('.xterm, .cm-editor')) event.stopImmediatePropagation();
    // a mac has no key for the menu of a row, and its browsers do nothing with this one.
    if (mac && event.key === 'F10' && event.shiftKey && !target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))) event.preventDefault();
    // control and enter does it since macos 15. cmd and enter is the key of the page.
    if (mac && event.key === 'Enter' && event.ctrlKey && !target.closest?.('input, textarea, .xterm, .cm-editor')) event.stopImmediatePropagation();
  }, true);
}

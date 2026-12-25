import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchKeys } from '../keys';

beforeEach(() => vi.stubGlobal('MouseEvent', Event));
afterEach(() => vi.unstubAllGlobals());

function pressed(mac: boolean, key: object, place = '') {
  const page = Object.assign(new EventTarget(), { closest: (selector: string) => place && selector.includes(place) || null });
  const seen: string[] = [];
  watchKeys(page, mac);
  page.addEventListener('keydown', () => seen.push('key'));
  page.addEventListener('contextmenu', event => { seen.push('menu'); event.preventDefault(); });
  const event = Object.assign(new Event('keydown', { cancelable: true }), key);
  page.dispatchEvent(event);
  return [...seen, ...event.defaultPrevented ? ['taken'] : []];
}

it('drops a composed text with escape without closing its dialog', () => {
  // safari sends the key after the composition has ended.
  for (const composing of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
    expect(pressed(false, { key: 'Escape', ...composing })).toEqual([]);
    expect(pressed(false, { key: 'Escape', ...composing }, '.xterm')).toEqual(['key']);
    expect(pressed(false, { key: 'a', ...composing })).toEqual(['key']);
  }
  expect(pressed(false, { key: 'Escape', isComposing: false, keyCode: 27 })).toEqual(['key']);
});

it('opens the menu of a row on a mac with the key that opens it elsewhere', () => {
  expect(pressed(true, { key: 'F10', shiftKey: true })).toEqual(['menu', 'key', 'taken']);
  expect(pressed(true, { key: 'F10', shiftKey: false })).toEqual(['key']);
  expect(pressed(false, { key: 'F10', shiftKey: true })).toEqual(['key']);
});

it('leaves control and enter to a mac, which opens the menu of the row with it', () => {
  const key = { key: 'Enter', ctrlKey: true };
  expect(pressed(true, key)).toEqual([]);
  for (const place of ['input', '.xterm', '.cm-editor']) expect(pressed(true, key, place)).toEqual(['key']);
  expect(pressed(true, { key: 'Enter', metaKey: true })).toEqual(['key']);
  expect(pressed(false, key)).toEqual(['key']);
});

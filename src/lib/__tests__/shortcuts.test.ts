import { expect, it } from 'vitest';
import { useSettingsStore } from '@/stores';
import { codeCommand, composes, copiesOrPastes, findKey, historyKey, KEYS, keyText, pageCommand, typesSymbol, viewDigit } from '../shortcuts';

const press = (key: string, tagName: string, mac = true) =>
  typesSymbol({ key, target: { tagName } as unknown as EventTarget }, mac);

it.each(['[', ']', '{', '}', '|', '@', '#'])('lets option and a digit type %s in a text field on a mac', key => {
  expect(press(key, 'INPUT')).toBe(true);
  expect(press(key, 'TEXTAREA')).toBe(true);
});

it('keeps the view shortcut for a digit, for symbols nobody types in a listing and outside text fields', () => {
  for (const key of ['5', '¡', '™', '•', 'Dead']) expect(press(key, 'TEXTAREA')).toBe(false);
  expect(press('[', 'BUTTON')).toBe(false);
  expect(typesSymbol({ key: '[', target: null }, true)).toBe(false);
});

it('keeps the shortcut elsewhere, where alt types nothing and the plain digit row can hold symbols', () => {
  expect(press('(', 'TEXTAREA', false)).toBe(false);
});

it('moves through the history with alt and an arrow, but not while text is typed or a dialog is open', () => {
  const pressed = (target: object | null, mac: boolean) => historyKey({ target: target as EventTarget | null }, mac);
  const inside = (selector: string) => ({ tagName: 'BUTTON', closest: (wanted: string) => wanted.includes(selector) || null });
  for (const mac of [true, false]) {
    expect(pressed(inside('nothing'), mac)).toBe('go');
    expect(pressed(null, mac)).toBe('go');
    expect(pressed(inside('[role=dialog]'), mac)).toBe('stay');
    for (const typing of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }]) {
      expect(pressed(typing, mac)).toBe(mac ? null : 'stay');
    }
  }
});

it('leaves copy and paste in the terminal to the browser, and ctrl+c on a mac to the command', () => {
  const held = { ctrlKey: true, altKey: false, metaKey: false, shiftKey: false };
  const [c, v] = [{ ...held, keyCode: 67 }, { ...held, keyCode: 86 }];
  expect([copiesOrPastes(c, true, false), copiesOrPastes(c, false, false), copiesOrPastes(v, false, false)]).toEqual([true, false, true]);
  expect(copiesOrPastes({ ...v, altKey: true }, true, false)).toBe(false);
  expect([copiesOrPastes(c, true, true), copiesOrPastes(v, true, true)]).toEqual([false, false]);
});

it('gives single letters a meaning in views of code only, and never while text is typed', () => {
  const pressed = (key: string, view: Parameters<typeof codeCommand>[1], target: object | null = { tagName: 'DIV', closest: () => null }, more = {}) =>
    codeCommand({ key, code: '', target: target as EventTarget | null, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, isComposing: false, ...more }, view);
  expect(pressed('x', 'disasm')).toBe('references');
  expect([pressed(' ', 'graph'), pressed('n', 'callgraph')]).toEqual(['graph', 'rename']);
  expect(pressed('Escape', 'decompiler')).toBe('back');
  expect([pressed('g', 'hex'), pressed('x', 'hex'), pressed(' ', 'hex')]).toEqual(['goTo', null, null]);
  expect([pressed('x', 'strings'), pressed('g', 'terminal'), pressed('toString', 'disasm')]).toEqual([null, null, null]);
  for (const held of ['ctrlKey', 'altKey', 'metaKey', 'isComposing']) expect(pressed('x', 'disasm', null, { [held]: true })).toBeNull();
  expect(pressed('x', 'disasm', { tagName: 'INPUT' })).toBeNull();
  expect(pressed('x', 'disasm', { tagName: 'DIV', isContentEditable: true })).toBeNull();
  const inside = (name: string) => ({ tagName: 'BUTTON', closest: (wanted: string) => wanted.includes(name) || null });
  expect(pressed('x', 'disasm', inside('[role=dialog]'))).toBeNull();
  expect([pressed(' ', 'disasm', inside('button')), pressed('x', 'disasm', inside('button'))]).toEqual([null, 'references']);
});

it('takes no single letter from someone who switched them off, and shows none in the menus', () => {
  const pressed = (key: string) => codeCommand({ key, code: '', target: null, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, isComposing: false }, 'disasm');
  expect([keyText(KEYS.rename), keyText(KEYS.graph)]).toEqual(['N', 'Space']);
  useSettingsStore.getState().setLetterKeys(false);
  expect(['n', ';', ' ', 'Escape'].map(pressed)).toEqual([null, null, null, 'back']);
  expect([keyText(KEYS.rename), keyText(KEYS.graph), keyText(KEYS.search)]).toEqual(['', '', 'Ctrl+K']);
  useSettingsStore.getState().resetSettings();
  expect(pressed('n')).toBe('rename');
});

it('leaves the key that ends a composition alone, which safari sends after it', () => {
  expect([[true, 13], [true, 229], [false, 229], [false, 13]].map(([isComposing, keyCode]) => composes({ isComposing, keyCode } as KeyboardEvent)))
    .toEqual([true, true, true, false]);
});

const none = { ctrlKey: false, altKey: false, metaKey: false, shiftKey: false };
const [ctrl, shift, cmd] = [{ ctrlKey: true }, { shiftKey: true }, { metaKey: true }];

it.each([
  ['english', 'k', 'KeyK', ctrl, 'search'], ['english', '/', 'Slash', ctrl, 'shortcuts'], ['english', 'F', 'KeyF', { ...ctrl, ...shift }, 'workspace'],
  ['english with caps lock', 'K', 'KeyK', ctrl, 'search'], ['english', '`', 'Backquote', ctrl, 'drawer'], ['english', '?', 'Slash', { ...ctrl, ...shift }, null],
  ['english', 'k', 'KeyK', { ...ctrl, ...shift }, null], ['english', 'f', 'KeyF', ctrl, null], ['english', 'k', 'KeyK', { ...ctrl, altKey: true }, null],
  ['dvorak', 'k', 'KeyV', ctrl, 'search'], ['dvorak', 't', 'KeyK', ctrl, null],
  ['german', '-', 'Slash', ctrl, null], ['german', '/', 'Digit7', { ...ctrl, ...shift }, 'shortcuts'], ['german', '^', 'Backquote', ctrl, 'drawer'], ['german', 'Dead', 'Backquote', ctrl, 'drawer'],
  ['french', ',', 'KeyM', ctrl, 'settings'], ['french', ';', 'Comma', ctrl, null], ['french', '/', 'Period', { ...ctrl, ...shift }, 'shortcuts'], ['french', '²', 'Backquote', ctrl, 'drawer'],
  ['swedish', '-', 'Slash', ctrl, null], ['swedish', '§', 'Backquote', ctrl, 'drawer'],
  ['russian', 'л', 'KeyK', ctrl, 'search'], ['russian', 'б', 'Comma', ctrl, 'settings'], ['greek', 'κ', 'KeyK', ctrl, 'search'],
])('knows the command of a key on a keyboard: %s %s', (_, key, code, held, command) => {
  expect(pageCommand({ ...none, key, code, ...held }, false)).toBe(command);
});

it('takes cmd on a mac, and ctrl only for the drawer', () => {
  expect(pageCommand({ ...none, ...cmd, key: 'k', code: 'KeyK' }, true)).toBe('search');
  expect(pageCommand({ ...none, ...ctrl, key: 'k', code: 'KeyK' }, true)).toBeNull();
  expect(pageCommand({ ...none, ...cmd, key: 'k', code: 'KeyK' }, false)).toBeNull();
  expect([pageCommand({ ...none, ...ctrl, key: '`', code: 'Backquote' }, true), pageCommand({ ...none, ...cmd, key: '`', code: 'Backquote' }, true)]).toEqual(['drawer', null]);
});

it('knows the key that searches in a view', () => {
  const press = (more: object, mac = false) => findKey({ key: 'f', code: 'KeyF', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...more }, mac);
  expect([press({ ctrlKey: true }), press({ metaKey: true }, true), press({ ctrlKey: true, key: 'а' })]).toEqual([true, true, true]);
  expect([press({}), press({ ctrlKey: true, shiftKey: true }), press({ metaKey: true }), press({ ctrlKey: true }, true), press({ ctrlKey: true, altKey: true })]).toEqual([false, false, false, false, false]);
});

it('finds the digit of a view by its place, and leaves the number pad to a field', () => {
  const digit = (code: string, held = {}, tagName = 'DIV') => viewDigit({ ...none, altKey: true, code, target: { tagName } as unknown as EventTarget, ...held });
  expect([digit('Digit3'), digit('Digit0'), digit('KeyA'), digit('Digit3', ctrl), digit('Digit3', shift)]).toEqual([3, null, null, null, null]);
  expect([digit('Numpad3'), digit('Numpad3', {}, 'INPUT'), digit('Digit3', {}, 'INPUT')]).toEqual([3, null, 3]);
  expect(viewDigit({ ...none, code: 'Digit3', target: null })).toBeNull();
});

it('finds the single letters on other keyboards', () => {
  const letter = (key: string, code: string, held = {}) => codeCommand({ ...none, key, code, target: null, isComposing: false, ...held }, 'disasm');
  expect([letter('G', 'KeyG'), letter('G', 'KeyG', shift), letter('п', 'KeyG'), letter('ž', 'KeyY')]).toEqual(['goTo', null, 'goTo', 'type']);
  // shift and comma on a german keyboard, the key beside the l on a swedish one, and without shift on a french one.
  expect([letter(';', 'Comma', shift), letter('ö', 'Semicolon'), letter(';', 'Comma')]).toEqual(['comment', 'comment', 'comment']);
  expect([letter('Dead', 'BracketLeft'), letter('Process', 'KeyG'), letter('Unidentified', '')]).toEqual([null, null, null]);
});
